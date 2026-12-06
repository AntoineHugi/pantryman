package org.pantry.services

import org.pantry.models.Recipe
import org.pantry.models.RecipeImportResponse
import org.pantry.models.RecipeIngredient
import org.pantry.models.RecipeInput
import org.pantry.models.RecipeSummary
import io.ktor.server.plugins.NotFoundException
import org.pantry.plugins.ForbiddenException
import org.pantry.repositories.RecipeRepository
import org.pantry.repositories.RecipeScope
import java.util.UUID
import kotlin.math.roundToLong

class RecipeService(
    private val repo: RecipeRepository
) {
    fun getAll(userId: UUID): List<RecipeSummary> = repo.getAll(userId)

    fun discover(userId: UUID): List<RecipeSummary> = repo.discover(userId)

    // Null if there's no such recipe or the user can't read it
    fun get(id: UUID, userId: UUID): Recipe? = repo.getFor(id, userId)

    fun canEdit(id: UUID, userId: UUID): Boolean = repo.canEdit(id, userId)

    /**
     * Where a recipe goes: [householdId] if given ("" = personal, the user's own), else the user's
     * first household (older apps don't say). Throws ForbiddenException if they aren't a member.
     */
    fun scopeFor(householdId: String?, userId: UUID): RecipeScope {
        if (householdId == null) return repo.defaultScope(userId)
        if (householdId.isEmpty()) return RecipeScope.Personal(userId)
        val id = parseHouseholdId(householdId)
        if (!repo.isMember(id, userId)) throw ForbiddenException("You are not a member of this household")
        return RecipeScope.Household(id)
    }

    fun create(input: RecipeInput, userId: UUID, scope: RecipeScope, isPublic: Boolean = false): Recipe {
        val id = repo.createAll(listOf(validate(input)), userId, scope, isPublic).single()
        return repo.get(id, userId)!!
    }

    // The route checks that the user can edit it
    fun update(id: UUID, input: RecipeInput, userId: UUID): Recipe {
        repo.update(id, validate(input))
        return repo.get(id, userId)!!
    }

    /**
     * Who it's shared with: [householdId] (null = personal) and public or not. Any member can make
     * it public or private; only its owner can move it, like a list. The route checks it's editable.
     */
    fun setSharing(id: UUID, householdId: String?, isPublic: Boolean, userId: UUID): Recipe {
        val recipe = repo.get(id, userId)!!
        val target = householdId?.let(::parseHouseholdId)
        if (target?.toString() != recipe.householdId) {
            if (recipe.ownerId != userId.toString()) {
                throw ForbiddenException("Only the person who owns this recipe can change who it's shared with")
            }
            if (target != null && !repo.isMember(target, userId)) throw ForbiddenException("You are not a member of this household")
        }
        repo.setSharing(id, target, isPublic, UUID.fromString(recipe.ownerId))
        return repo.get(id, userId)!!
    }

    // The route checks that the user can edit it
    fun delete(id: UUID): Boolean = repo.delete(id)

    // Another household's public recipe, saved to one of the user's (or their personal recipes)
    fun save(id: UUID, scope: RecipeScope, userId: UUID): Recipe {
        val recipe = repo.getFor(id, userId) ?: throw NotFoundException("Recipe not found")
        if (!recipe.isPublic || recipe.availableUntil != null) throw IllegalArgumentException("This recipe isn't shared any more")
        if (inScope(recipe, scope)) throw IllegalArgumentException("This recipe is already there")
        repo.save(id, scope)
        return repo.get(id, userId)!!
    }

    fun unsave(id: UUID, scope: RecipeScope, userId: UUID): Recipe? {
        repo.unsave(id, scope)
        return repo.getFor(id, userId)
    }

    // A copy of a recipe the user can read, as a new private recipe of [scope]; replaces it there if it was saved
    fun copy(id: UUID, scope: RecipeScope, userId: UUID): Recipe {
        val recipe = repo.getFor(id, userId) ?: throw NotFoundException("Recipe not found")
        val input = RecipeInput(
            name = recipe.name,
            servings = recipe.servings,
            description = recipe.description,
            prepMinutes = recipe.prepMinutes,
            cookMinutes = recipe.cookMinutes,
            tags = recipe.tags,
            sourceUrl = recipe.sourceUrl,
            ingredients = recipe.ingredients,
            steps = recipe.steps,
            notes = recipe.notes
        )
        val newId = repo.createAll(listOf(input), userId, scope).single()
        repo.unsave(id, scope)
        return repo.get(newId, userId)!!
    }

    fun purgeDeleted(): Int = repo.purgeDeleted()

    private fun inScope(recipe: Recipe, scope: RecipeScope) = when (scope) {
        is RecipeScope.Household -> recipe.householdId == scope.id.toString()
        is RecipeScope.Personal -> recipe.householdId == null && recipe.ownerId == scope.userId.toString()
    }

    private fun parseHouseholdId(value: String): UUID = try {
        UUID.fromString(value)
    } catch (e: IllegalArgumentException) {
        throw IllegalArgumentException("Invalid householdId")
    }

    /**
     * Imports a file of recipes (docs/recipe-format.md) into [scope]. Every recipe is validated first
     * and nothing is saved if one is invalid; the error names the recipe. Recipes already there under
     * the same name are skipped, so importing the same file twice is harmless.
     */
    fun import(inputs: List<RecipeInput>, userId: UUID, scope: RecipeScope = RecipeScope.Personal(userId)): RecipeImportResponse {
        if (inputs.isEmpty()) throw IllegalArgumentException("The file has no recipes")
        if (inputs.size > MAX_IMPORT) throw IllegalArgumentException("At most $MAX_IMPORT recipes per import")

        val recipes = inputs.mapIndexed { index, input ->
            try {
                validate(input)
            } catch (e: IllegalArgumentException) {
                val label = input.name.trim().ifBlank { null }?.let { "\"$it\"" } ?: "number ${index + 1}"
                throw IllegalArgumentException("Recipe $label: ${e.message}")
            }
        }

        val existing = repo.namesIn(scope).toMutableSet()
        val (skipped, new) = recipes.partition { !existing.add(it.name.lowercase()) }
        val ids = repo.createAll(new, userId, scope)
        return RecipeImportResponse(imported = repo.getSummaries(ids, userId), skipped = skipped.map { it.name })
    }

    // Trims and normalizes the recipe; throws IllegalArgumentException with a readable message
    fun validate(input: RecipeInput): RecipeInput {
        if (input.formatVersion != 1) throw IllegalArgumentException("Unsupported formatVersion ${input.formatVersion}")

        val name = required(input.name, "name", MAX_NAME_LENGTH)
        if (input.servings !in 1..MAX_SERVINGS) throw IllegalArgumentException("servings must be between 1 and $MAX_SERVINGS")

        val tags = input.tags.map { it.trim().lowercase() }.filter { it.isNotEmpty() }.distinct()
        if (tags.size > MAX_TAGS) throw IllegalArgumentException("At most $MAX_TAGS tags")
        tags.forEach { if (it.length > MAX_TAG_LENGTH) throw IllegalArgumentException("Tag \"$it\" is too long") }

        val sourceUrl = optional(input.sourceUrl, "sourceUrl", MAX_URL_LENGTH)
        if (sourceUrl != null && !(sourceUrl.startsWith("https://") || sourceUrl.startsWith("http://"))) {
            throw IllegalArgumentException("sourceUrl must start with http:// or https://")
        }

        if (input.ingredients.isEmpty()) throw IllegalArgumentException("A recipe needs at least one ingredient")
        if (input.ingredients.size > MAX_INGREDIENTS) throw IllegalArgumentException("At most $MAX_INGREDIENTS ingredients")
        val ingredients = input.ingredients.mapIndexed { index, ingredient ->
            try {
                validateIngredient(ingredient)
            } catch (e: IllegalArgumentException) {
                throw IllegalArgumentException("Ingredient ${index + 1}: ${e.message}")
            }
        }

        val steps = input.steps.map { it.trim() }.filter { it.isNotEmpty() }
        if (steps.size > MAX_STEPS) throw IllegalArgumentException("At most $MAX_STEPS steps")
        steps.forEachIndexed { index, step ->
            if (step.length > MAX_TEXT_LENGTH) throw IllegalArgumentException("Step ${index + 1} is too long")
        }

        return RecipeInput(
            name = name,
            servings = input.servings,
            description = optional(input.description, "description", MAX_DESCRIPTION_LENGTH),
            prepMinutes = minutes(input.prepMinutes, "prepMinutes"),
            cookMinutes = minutes(input.cookMinutes, "cookMinutes"),
            tags = tags,
            sourceUrl = sourceUrl,
            ingredients = ingredients,
            steps = steps,
            notes = optional(input.notes, "notes", MAX_TEXT_LENGTH)
        )
    }

    private fun validateIngredient(ingredient: RecipeIngredient): RecipeIngredient {
        // Lowercase so "Onion" and "onion" merge on the grocery list
        val name = required(ingredient.name, "name", MAX_INGREDIENT_NAME_LENGTH).lowercase()
        val amount = ingredient.amount?.let {
            if (it.isNaN() || it <= 0 || it > MAX_AMOUNT) throw IllegalArgumentException("amount must be more than 0 and at most $MAX_AMOUNT")
            // The column keeps 3 decimals
            (it * 1000).roundToLong() / 1000.0
        }
        val unit = ingredient.unit?.trim()?.lowercase()?.ifEmpty { null }
        if (unit != null && unit !in UNITS) {
            throw IllegalArgumentException("Unknown unit \"$unit\" (use one of ${UNITS.joinToString(", ")}, or null for a count)")
        }
        return RecipeIngredient(
            name = name,
            amount = amount,
            unit = unit,
            note = optional(ingredient.note, "note", MAX_NOTE_LENGTH),
            section = optional(ingredient.section, "section", MAX_SECTION_LENGTH),
            optional = ingredient.optional
        )
    }

    private fun required(value: String, field: String, maxLength: Int): String {
        val trimmed = value.trim().replace(Regex("\\s+"), " ")
        if (trimmed.isEmpty()) throw IllegalArgumentException("$field cannot be blank")
        if (trimmed.length > maxLength) throw IllegalArgumentException("$field is too long (at most $maxLength characters)")
        return trimmed
    }

    private fun optional(value: String?, field: String, maxLength: Int): String? {
        val trimmed = value?.trim()?.ifEmpty { null } ?: return null
        if (trimmed.length > maxLength) throw IllegalArgumentException("$field is too long (at most $maxLength characters)")
        return trimmed
    }

    private fun minutes(value: Int?, field: String): Int? {
        if (value != null && value !in 0..MAX_MINUTES) throw IllegalArgumentException("$field must be between 0 and $MAX_MINUTES")
        return value
    }

    companion object {
        // Keep in step with docs/recipe-format.md and the frontend (utils/recipeText.ts)
        val UNITS = listOf("g", "kg", "ml", "l", "tsp", "tbsp", "cup", "pinch", "clove", "can", "bunch", "slice", "pack")

        const val MAX_IMPORT = 200
        const val MAX_NAME_LENGTH = 200
        const val MAX_SERVINGS = 100
        const val MAX_TAGS = 20
        const val MAX_TAG_LENGTH = 50
        const val MAX_URL_LENGTH = 2000
        const val MAX_INGREDIENTS = 100
        const val MAX_INGREDIENT_NAME_LENGTH = 100
        const val MAX_NOTE_LENGTH = 255
        const val MAX_SECTION_LENGTH = 100
        const val MAX_AMOUNT = 100_000.0
        const val MAX_STEPS = 100
        const val MAX_DESCRIPTION_LENGTH = 1000
        const val MAX_TEXT_LENGTH = 5000
        const val MAX_MINUTES = 7 * 24 * 60
    }
}
