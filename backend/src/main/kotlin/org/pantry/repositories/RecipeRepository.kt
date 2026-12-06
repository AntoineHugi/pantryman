package org.pantry.repositories

import org.jetbrains.exposed.sql.*
import org.jetbrains.exposed.sql.SqlExpressionBuilder.eq
import org.jetbrains.exposed.sql.SqlExpressionBuilder.inList
import org.jetbrains.exposed.sql.SqlExpressionBuilder.inSubQuery
import org.jetbrains.exposed.sql.SqlExpressionBuilder.isNotNull
import org.jetbrains.exposed.sql.SqlExpressionBuilder.isNull
import org.jetbrains.exposed.sql.SqlExpressionBuilder.less
import org.jetbrains.exposed.sql.javatime.CurrentTimestamp
import org.jetbrains.exposed.sql.statements.UpdateBuilder
import org.jetbrains.exposed.sql.transactions.transaction
import org.pantry.models.Recipe
import org.pantry.models.RecipeIngredient
import org.pantry.models.RecipeInput
import org.pantry.models.RecipeSummary
import org.pantry.postgres.tables.HouseholdMemberTable
import org.pantry.postgres.tables.MealPlanEntryTable
import org.pantry.postgres.tables.MealPlanTable
import org.pantry.postgres.tables.RecipeIngredientTable
import org.pantry.postgres.tables.RecipeSaveTable
import org.pantry.postgres.tables.RecipeStepTable
import org.pantry.postgres.tables.RecipeTable
import org.pantry.postgres.tables.RecipeTagTable
import java.math.BigDecimal
import java.time.Duration
import java.time.Instant
import java.util.UUID

// Where a recipe lives, or where a saved one is saved: a household, or one user's personal recipes
sealed interface RecipeScope {
    data class Household(val id: UUID) : RecipeScope
    data class Personal(val userId: UUID) : RecipeScope
}

/**
 * The list rule: a user can see and edit a recipe they own or that belongs to one of their
 * households ("in scope"). Besides that they can read a public recipe (Discover) and a public
 * recipe they saved, also during the [KEEP_DELETED] after its owner deleted it.
 */
class RecipeRepository {

    private fun userHouseholds(userId: UUID) = HouseholdMemberTable
        .select(HouseholdMemberTable.householdId)
        .where { HouseholdMemberTable.userId eq userId }

    // isNotNull: so that not(inScope) is true, not NULL, for someone else's personal recipe
    private fun inScope(userId: UUID): Op<Boolean> =
        (RecipeTable.ownerId eq userId) or
            (RecipeTable.householdId.isNotNull() and (RecipeTable.householdId inSubQuery userHouseholds(userId)))

    private fun savedBy(userId: UUID): Op<Boolean> = RecipeTable.id inSubQuery RecipeSaveTable
        .select(RecipeSaveTable.recipeId)
        .where { (RecipeSaveTable.userId eq userId) or (RecipeSaveTable.householdId inSubQuery userHouseholds(userId)) }

    private fun readableBy(userId: UUID): Op<Boolean> =
        (inScope(userId) and RecipeTable.deletedAt.isNull()) or
            (RecipeTable.isPublic eq true and (RecipeTable.deletedAt.isNull() or savedBy(userId)))

    fun isMember(householdId: UUID, userId: UUID): Boolean = transaction {
        HouseholdMemberTable.selectAll()
            .where { (HouseholdMemberTable.householdId eq householdId) and (HouseholdMemberTable.userId eq userId) }
            .any()
    }

    // Where older apps (which don't say) create recipes: the user's first household, or personal
    fun defaultScope(userId: UUID): RecipeScope = transaction {
        HouseholdMemberTable.select(HouseholdMemberTable.householdId)
            .where { HouseholdMemberTable.userId eq userId }
            .orderBy(HouseholdMemberTable.joinedAt to SortOrder.ASC, HouseholdMemberTable.householdId to SortOrder.ASC)
            .limit(1)
            .map { RecipeScope.Household(it[HouseholdMemberTable.householdId]) }
            .singleOrNull() ?: RecipeScope.Personal(userId)
    }

    // The recipes page: the user's own and their households' recipes, plus the ones they saved. Alphabetical.
    fun getAll(userId: UUID): List<RecipeSummary> = transaction {
        summaries(userId) {
            (inScope(userId) and RecipeTable.deletedAt.isNull()) or (RecipeTable.isPublic eq true and savedBy(userId))
        }
    }

    // Public recipes of other households, saved by the user or not
    fun discover(userId: UUID): List<RecipeSummary> = transaction {
        summaries(userId) { RecipeTable.isPublic eq true and RecipeTable.deletedAt.isNull() and not(inScope(userId)) }
    }

    // Null if there is no such recipe or the user can't read it
    fun getFor(id: UUID, userId: UUID): Recipe? = transaction {
        val readable = RecipeTable.select(RecipeTable.id).where { (RecipeTable.id eq id) and readableBy(userId) }.any()
        if (readable) get(id, userId) else null
    }

    // The user can edit or delete it: in scope and not deleted
    fun canEdit(id: UUID, userId: UUID): Boolean = transaction {
        RecipeTable.select(RecipeTable.id)
            .where { (RecipeTable.id eq id) and inScope(userId) and RecipeTable.deletedAt.isNull() }
            .any()
    }

    // Not scoped: for the services, once access has been checked. [viewer] sets canEdit and the saved fields.
    fun get(id: UUID, viewer: UUID? = null): Recipe? = transaction {
        val row = RecipeTable.selectAll().where { RecipeTable.id eq id }.singleOrNull() ?: return@transaction null
        val ingredients = RecipeIngredientTable.selectAll()
            .where { RecipeIngredientTable.recipeId eq id }
            .orderBy(RecipeIngredientTable.position to SortOrder.ASC)
            .map {
                RecipeIngredient(
                    name = it[RecipeIngredientTable.name],
                    amount = it[RecipeIngredientTable.amount]?.toDouble(),
                    unit = it[RecipeIngredientTable.unit],
                    note = it[RecipeIngredientTable.note],
                    section = it[RecipeIngredientTable.section],
                    optional = it[RecipeIngredientTable.optional]
                )
            }
        val steps = RecipeStepTable.selectAll()
            .where { RecipeStepTable.recipeId eq id }
            .orderBy(RecipeStepTable.position to SortOrder.ASC)
            .map { it[RecipeStepTable.text] }
        val s = row.toSummary(tagsOf(id), viewer?.let { ViewerContext.load(it, listOf(id)) })
        Recipe(
            id = s.id,
            createdBy = s.createdBy,
            ownerId = s.ownerId,
            householdId = s.householdId,
            isPublic = s.isPublic,
            canEdit = s.canEdit,
            savedHouseholdIds = s.savedHouseholdIds,
            savedPersonally = s.savedPersonally,
            availableUntil = s.availableUntil,
            name = s.name,
            servings = s.servings,
            description = s.description,
            prepMinutes = s.prepMinutes,
            cookMinutes = s.cookMinutes,
            tags = s.tags,
            sourceUrl = row[RecipeTable.sourceUrl],
            ingredients = ingredients,
            steps = steps,
            notes = row[RecipeTable.notes]
        )
    }

    // Lowercase names of the recipes in a scope, so an import can skip ones already there
    fun namesIn(scope: RecipeScope): Set<String> = transaction {
        RecipeTable.select(RecipeTable.name)
            .where { scopeOp(scope) and RecipeTable.deletedAt.isNull() }
            .map { it[RecipeTable.name].lowercase() }
            .toSet()
    }

    // All or nothing: one transaction, so a failing recipe leaves none of the others behind
    fun createAll(recipes: List<RecipeInput>, createdBy: UUID, scope: RecipeScope, isPublic: Boolean = false): List<UUID> = transaction {
        recipes.map { recipe ->
            val id = UUID.randomUUID()
            RecipeTable.insert {
                it[RecipeTable.id] = id
                it[RecipeTable.createdBy] = createdBy
                it[RecipeTable.ownerId] = createdBy
                it[RecipeTable.householdId] = (scope as? RecipeScope.Household)?.id
                it[RecipeTable.isPublic] = isPublic
                writeFields(it, recipe)
            }
            insertChildren(id, recipe)
            id
        }
    }

    fun update(id: UUID, recipe: RecipeInput) = transaction {
        RecipeTable.update({ RecipeTable.id eq id }) {
            writeFields(it, recipe)
            it[updatedAt] = CurrentTimestamp
        }
        deleteChildren(id)
        insertChildren(id, recipe)
    }

    // Moving it to another scope makes [ownerId] its owner (the route checks they may)
    fun setSharing(id: UUID, householdId: UUID?, isPublic: Boolean, ownerId: UUID) = transaction {
        RecipeTable.update({ RecipeTable.id eq id }) {
            it[RecipeTable.householdId] = householdId
            it[RecipeTable.isPublic] = isPublic
            it[RecipeTable.ownerId] = ownerId
            it[updatedAt] = CurrentTimestamp
        }
        // A household doesn't need to have its own recipe saved
        RecipeSaveTable.deleteWhere {
            (recipeId eq id) and if (householdId != null) (RecipeSaveTable.householdId eq householdId) else (userId eq ownerId)
        }
    }

    /**
     * A public recipe that others saved stays for them for [KEEP_DELETED] (soft delete), so they can
     * save a copy; it disappears from its own household's recipes and meal plans at once. Any other
     * recipe is deleted with its ingredients, steps, tags and meals (ON DELETE CASCADE).
     */
    fun delete(id: UUID, now: Instant = Instant.now()): Boolean = transaction {
        val row = RecipeTable.selectAll().where { (RecipeTable.id eq id) and RecipeTable.deletedAt.isNull() }.singleOrNull()
            ?: return@transaction false
        val saved = RecipeSaveTable.selectAll().where { RecipeSaveTable.recipeId eq id }.any()
        if (!row[RecipeTable.isPublic] || !saved) {
            return@transaction RecipeTable.deleteWhere { RecipeTable.id eq id } > 0
        }
        RecipeTable.update({ RecipeTable.id eq id }) { it[deletedAt] = now }
        val householdId = row[RecipeTable.householdId]
        val ownPlans = MealPlanTable.select(MealPlanTable.id).where {
            if (householdId != null) MealPlanTable.householdId eq householdId
            else (MealPlanTable.householdId.isNull() and (MealPlanTable.userId eq row[RecipeTable.ownerId]))
        }
        MealPlanEntryTable.deleteWhere { (recipeId eq id) and (planId inSubQuery ownPlans) }
        true
    }

    // Deleted recipes whose time is up, with their meals in the plans of those who saved them
    fun purgeDeleted(now: Instant = Instant.now()): Int = transaction {
        val cutoff = now.minus(KEEP_DELETED)
        RecipeTable.deleteWhere { deletedAt less cutoff }
    }

    // Saving twice is harmless
    fun save(id: UUID, scope: RecipeScope) = transaction {
        if (RecipeSaveTable.selectAll().where { (RecipeSaveTable.recipeId eq id) and saveScopeOp(scope) }.any()) return@transaction
        RecipeSaveTable.insert {
            it[RecipeSaveTable.id] = UUID.randomUUID()
            it[recipeId] = id
            it[householdId] = (scope as? RecipeScope.Household)?.id
            it[userId] = (scope as? RecipeScope.Personal)?.userId
        }
    }

    fun unsave(id: UUID, scope: RecipeScope): Boolean = transaction {
        RecipeSaveTable.deleteWhere { (recipeId eq id) and saveScopeOp(scope) } > 0
    }

    private fun scopeOp(scope: RecipeScope): Op<Boolean> = when (scope) {
        is RecipeScope.Household -> RecipeTable.householdId eq scope.id
        is RecipeScope.Personal -> RecipeTable.householdId.isNull() and (RecipeTable.ownerId eq scope.userId)
    }

    private fun saveScopeOp(scope: RecipeScope): Op<Boolean> = when (scope) {
        is RecipeScope.Household -> RecipeSaveTable.householdId eq scope.id
        is RecipeScope.Personal -> RecipeSaveTable.userId eq scope.userId
    }

    private fun RecipeTable.writeFields(it: UpdateBuilder<*>, recipe: RecipeInput) {
        it[name] = recipe.name
        it[servings] = recipe.servings
        it[description] = recipe.description
        it[prepMinutes] = recipe.prepMinutes
        it[cookMinutes] = recipe.cookMinutes
        it[sourceUrl] = recipe.sourceUrl
        it[notes] = recipe.notes
    }

    private fun insertChildren(id: UUID, recipe: RecipeInput) {
        RecipeIngredientTable.batchInsert(recipe.ingredients.withIndex()) { (index, ingredient) ->
            this[RecipeIngredientTable.recipeId] = id
            this[RecipeIngredientTable.position] = index
            this[RecipeIngredientTable.name] = ingredient.name
            this[RecipeIngredientTable.amount] = ingredient.amount?.let { BigDecimal.valueOf(it) }
            this[RecipeIngredientTable.unit] = ingredient.unit
            this[RecipeIngredientTable.note] = ingredient.note
            this[RecipeIngredientTable.section] = ingredient.section
            this[RecipeIngredientTable.optional] = ingredient.optional
        }
        RecipeStepTable.batchInsert(recipe.steps.withIndex()) { (index, step) ->
            this[RecipeStepTable.recipeId] = id
            this[RecipeStepTable.position] = index
            this[RecipeStepTable.text] = step
        }
        RecipeTagTable.batchInsert(recipe.tags) { tag ->
            this[RecipeTagTable.recipeId] = id
            this[RecipeTagTable.tag] = tag
        }
    }

    private fun deleteChildren(id: UUID) {
        RecipeIngredientTable.deleteWhere { recipeId eq id }
        RecipeStepTable.deleteWhere { recipeId eq id }
        RecipeTagTable.deleteWhere { recipeId eq id }
    }

    private fun tagsOf(id: UUID): List<String> =
        RecipeTagTable.select(RecipeTagTable.tag)
            .where { RecipeTagTable.recipeId eq id }
            .orderBy(RecipeTagTable.tag to SortOrder.ASC)
            .map { it[RecipeTagTable.tag] }

    // What the per-user fields of a recipe need: the user's households and where they saved the recipes
    private class ViewerContext(
        val userId: UUID,
        val households: Set<UUID>,
        // recipe ID → households of the user's that saved it (null = saved personally)
        val saves: Map<UUID, List<UUID?>>
    ) {
        companion object {
            fun load(userId: UUID, recipeIds: List<UUID>): ViewerContext {
                val households = HouseholdMemberTable.select(HouseholdMemberTable.householdId)
                    .where { HouseholdMemberTable.userId eq userId }
                    .map { it[HouseholdMemberTable.householdId] }
                    .toSet()
                val saves = if (recipeIds.isEmpty()) emptyMap() else RecipeSaveTable.selectAll()
                    .where {
                        (RecipeSaveTable.recipeId inList recipeIds) and
                            ((RecipeSaveTable.userId eq userId) or (RecipeSaveTable.householdId inList households.toList()))
                    }
                    .groupBy({ it[RecipeSaveTable.recipeId] }, { it[RecipeSaveTable.householdId] })
                return ViewerContext(userId, households, saves)
            }
        }
    }

    private fun summaries(userId: UUID, where: SqlExpressionBuilder.() -> Op<Boolean>): List<RecipeSummary> {
        val rows = RecipeTable.selectAll().where(where)
            .orderBy(RecipeTable.name.lowerCase() to SortOrder.ASC, RecipeTable.id to SortOrder.ASC)
            .toList()
        val ids = rows.map { it[RecipeTable.id] }
        if (ids.isEmpty()) return emptyList()
        val tags = RecipeTagTable.selectAll()
            .where { RecipeTagTable.recipeId inList ids }
            .orderBy(RecipeTagTable.tag to SortOrder.ASC)
            .groupBy({ it[RecipeTagTable.recipeId] }, { it[RecipeTagTable.tag] })
        val viewer = ViewerContext.load(userId, ids)
        return rows.map { it.toSummary(tags[it[RecipeTable.id]].orEmpty(), viewer) }
    }

    private fun ResultRow.toSummary(tags: List<String>, viewer: ViewerContext?): RecipeSummary {
        val id = this[RecipeTable.id]
        val householdId = this[RecipeTable.householdId]
        val deletedAt = this[RecipeTable.deletedAt]
        val saves = viewer?.saves?.get(id).orEmpty()
        val inScope = viewer != null &&
            (this[RecipeTable.ownerId] == viewer.userId || (householdId != null && householdId in viewer.households))
        return RecipeSummary(
            id = id.toString(),
            createdBy = this[RecipeTable.createdBy]?.toString(),
            ownerId = this[RecipeTable.ownerId].toString(),
            householdId = householdId?.toString(),
            isPublic = this[RecipeTable.isPublic],
            canEdit = inScope && deletedAt == null,
            savedHouseholdIds = saves.filterNotNull().map { it.toString() }.sorted(),
            savedPersonally = saves.any { it == null },
            availableUntil = deletedAt?.plus(KEEP_DELETED)?.toString(),
            name = this[RecipeTable.name],
            servings = this[RecipeTable.servings],
            description = this[RecipeTable.description],
            prepMinutes = this[RecipeTable.prepMinutes],
            cookMinutes = this[RecipeTable.cookMinutes],
            tags = tags
        )
    }

    // Summaries of the given recipes, in the given order (e.g. what an import just added)
    fun getSummaries(ids: List<UUID>, userId: UUID): List<RecipeSummary> = transaction {
        if (ids.isEmpty()) return@transaction emptyList()
        val byId = summaries(userId) { RecipeTable.id inList ids }.associateBy { it.id }
        ids.mapNotNull { byId[it.toString()] }
    }

    companion object {
        // How long those who saved a recipe keep it after its owner deleted it
        val KEEP_DELETED: Duration = Duration.ofDays(14)
    }
}
