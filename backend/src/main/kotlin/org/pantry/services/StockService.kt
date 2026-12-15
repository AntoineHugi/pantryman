package org.pantry.services

import org.pantry.models.CreateStockItemRequest
import org.pantry.models.StockItem
import org.pantry.models.UpdateStockItemRequest
import org.pantry.repositories.PantryScope
import org.pantry.repositories.StockRepository
import java.time.LocalDate
import java.time.format.DateTimeParseException
import java.util.UUID
import kotlin.math.roundToLong

/**
 * The Pantry: what a household (or one user) has in the fridge, the freezer and dry storage.
 * Adding something that's already there ("2 eggs" next to 6) is merged on the device, which sends
 * the new total as an update: unlike adding on the server, that is safe to send twice.
 */
class StockService(private val repo: StockRepository) {

    fun getAll(scope: PantryScope): List<StockItem> = repo.getAll(scope)

    fun get(id: UUID): Pair<PantryScope, StockItem>? = repo.get(id)

    /**
     * The route checks the user may use [scope]. With an ID that's already in this pantry, the
     * request is a retry of one that went through: that item is returned. Another pantry's ID is refused.
     */
    fun create(scope: PantryScope, request: CreateStockItemRequest): StockItem {
        val id = request.id?.let { parseId(it) }
        if (id != null) {
            repo.get(id)?.let { (itemScope, item) ->
                if (itemScope == scope) return item
                throw IllegalArgumentException("Item ID already in use")
            }
        }
        return repo.create(
            id = id ?: UUID.randomUUID(),
            scope = scope,
            storage = validStorage(request.storage),
            name = validName(request.name),
            quantity = validQuantity(request.quantity),
            unit = validUnit(request.unit),
            expiresOn = validDate(request.expiresOn)
        )
    }

    // The route checks access to the item
    fun update(existing: StockItem, update: UpdateStockItemRequest): StockItem? = repo.update(
        id = UUID.fromString(existing.id),
        storage = update.storage?.let { validStorage(it) } ?: existing.storage,
        name = update.name?.let { validName(it) } ?: existing.name,
        quantity = validQuantity(update.quantity ?: existing.quantity),
        unit = if (update.unit == null) existing.unit else validUnit(update.unit),
        expiresOn = if (update.expiresOn == null) existing.expiresOn?.let(LocalDate::parse) else validDate(update.expiresOn)
    )

    fun delete(id: UUID): Boolean = repo.delete(id)

    private fun parseId(raw: String): UUID = try {
        UUID.fromString(raw)
    } catch (e: IllegalArgumentException) {
        throw IllegalArgumentException("Invalid item ID")
    }

    private fun validStorage(storage: String): String {
        if (storage !in STORAGES) throw IllegalArgumentException("storage must be fridge, freezer or dry")
        return storage
    }

    private fun validName(name: String): String {
        val trimmed = name.trim().replace(Regex("\\s+"), " ")
        if (trimmed.isEmpty()) throw IllegalArgumentException("Name cannot be blank")
        if (trimmed.length > MAX_NAME_LENGTH) throw IllegalArgumentException("Name is too long")
        return trimmed
    }

    private fun validQuantity(quantity: Double): Double {
        if (quantity.isNaN() || quantity <= 0) throw IllegalArgumentException("Quantity must be more than 0")
        if (quantity > ItemService.MAX_QUANTITY) throw IllegalArgumentException("Quantity is too large")
        return (quantity * 1000).roundToLong() / 1000.0
    }

    private fun validUnit(unit: String?): String? {
        val trimmed = unit?.trim()?.lowercase()?.ifEmpty { null } ?: return null
        if (trimmed !in RecipeService.UNITS) throw IllegalArgumentException("Unknown unit \"$trimmed\"")
        return trimmed
    }

    // "YYYY-MM-DD"; null or "" for no date
    private fun validDate(value: String?): LocalDate? {
        if (value.isNullOrBlank()) return null
        return try {
            LocalDate.parse(value.trim())
        } catch (e: DateTimeParseException) {
            throw IllegalArgumentException("expiresOn must be a date like 2026-12-31")
        }
    }

    companion object {
        val STORAGES = listOf("fridge", "freezer", "dry")
        const val MAX_NAME_LENGTH = 200
    }
}
