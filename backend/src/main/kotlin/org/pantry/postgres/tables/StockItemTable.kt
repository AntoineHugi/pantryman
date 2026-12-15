package org.pantry.postgres.tables

import org.jetbrains.exposed.sql.ReferenceOption
import org.jetbrains.exposed.sql.Table
import org.jetbrains.exposed.sql.javatime.CurrentTimestamp
import org.jetbrains.exposed.sql.javatime.date
import org.jetbrains.exposed.sql.javatime.timestamp
import java.math.BigDecimal

// The Pantry: what a household (or one user) has at home, by storage space (exactly one owner of the two)
object StockItemTable : Table("stock_items") {
    val id = uuid("id")
    val userId = uuid("user_id").references(UserTable.id, onDelete = ReferenceOption.CASCADE).nullable().index()
    val householdId = uuid("household_id").references(HouseholdTable.id, onDelete = ReferenceOption.CASCADE).nullable().index()
    // "fridge", "freezer" or "dry"
    val storage = varchar("storage", 10)
    val name = varchar("name", 255)
    val quantity = decimal("quantity", 12, 3).default(BigDecimal.ONE)
    val unit = varchar("unit", 16).nullable()
    val expiresOn = date("expires_on").nullable()
    val createdAt = timestamp("created_at").defaultExpression(CurrentTimestamp)

    override val primaryKey = PrimaryKey(id)
}
