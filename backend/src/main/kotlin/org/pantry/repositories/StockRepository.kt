package org.pantry.repositories

import org.jetbrains.exposed.sql.*
import org.jetbrains.exposed.sql.SqlExpressionBuilder.eq
import org.jetbrains.exposed.sql.SqlExpressionBuilder.isNull
import org.jetbrains.exposed.sql.transactions.transaction
import org.pantry.models.StockItem
import org.pantry.postgres.tables.StockItemTable
import java.math.BigDecimal
import java.time.LocalDate
import java.util.UUID

// The Pantry's items. A scope (PantryScope) is a household's pantry, or one user's personal one.
class StockRepository {

    private fun PantryScope.condition(): Op<Boolean> = when (this) {
        is PantryScope.Personal -> (StockItemTable.userId eq userId) and StockItemTable.householdId.isNull()
        is PantryScope.Household -> StockItemTable.householdId eq householdId
    }

    fun getAll(scope: PantryScope): List<StockItem> = transaction {
        StockItemTable.selectAll().where { scope.condition() }
            .orderBy(StockItemTable.createdAt to SortOrder.ASC, StockItemTable.id to SortOrder.ASC)
            .map { it.toStockItem() }
    }

    // The item and the pantry it belongs to, for the route's access check
    fun get(id: UUID): Pair<PantryScope, StockItem>? = transaction {
        StockItemTable.selectAll().where { StockItemTable.id eq id }.singleOrNull()?.let { row ->
            row.scope() to row.toStockItem()
        }
    }

    fun create(
        id: UUID,
        scope: PantryScope,
        storage: String,
        name: String,
        quantity: Double,
        unit: String?,
        expiresOn: LocalDate?
    ): StockItem = transaction {
        StockItemTable.insert {
            it[StockItemTable.id] = id
            when (scope) {
                is PantryScope.Personal -> it[userId] = scope.userId
                is PantryScope.Household -> it[householdId] = scope.householdId
            }
            it[StockItemTable.storage] = storage
            it[StockItemTable.name] = name
            it[StockItemTable.quantity] = BigDecimal.valueOf(quantity)
            it[StockItemTable.unit] = unit
            it[StockItemTable.expiresOn] = expiresOn
        }
        StockItemTable.selectAll().where { StockItemTable.id eq id }.single().toStockItem()
    }

    fun update(
        id: UUID,
        storage: String,
        name: String,
        quantity: Double,
        unit: String?,
        expiresOn: LocalDate?
    ): StockItem? = transaction {
        val updated = StockItemTable.update({ StockItemTable.id eq id }) {
            it[StockItemTable.storage] = storage
            it[StockItemTable.name] = name
            it[StockItemTable.quantity] = BigDecimal.valueOf(quantity)
            it[StockItemTable.unit] = unit
            it[StockItemTable.expiresOn] = expiresOn
        }
        if (updated == 0) null else StockItemTable.selectAll().where { StockItemTable.id eq id }.single().toStockItem()
    }

    fun delete(id: UUID): Boolean = transaction {
        StockItemTable.deleteWhere { StockItemTable.id eq id } > 0
    }

    private fun ResultRow.scope(): PantryScope =
        this[StockItemTable.householdId]?.let { PantryScope.Household(it) } ?: PantryScope.Personal(this[StockItemTable.userId]!!)

    private fun ResultRow.toStockItem() = StockItem(
        id = this[StockItemTable.id].toString(),
        householdId = this[StockItemTable.householdId]?.toString(),
        storage = this[StockItemTable.storage],
        name = this[StockItemTable.name],
        quantity = this[StockItemTable.quantity].toDouble(),
        unit = this[StockItemTable.unit],
        expiresOn = this[StockItemTable.expiresOn]?.toString()
    )
}
