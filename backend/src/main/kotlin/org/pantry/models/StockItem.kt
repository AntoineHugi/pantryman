package org.pantry.models

import kotlinx.serialization.EncodeDefault
import kotlinx.serialization.ExperimentalSerializationApi
import kotlinx.serialization.Serializable

// An item in the Pantry (fridge, freezer or dry storage)
@OptIn(ExperimentalSerializationApi::class)
@Serializable
data class StockItem(
    val id: String,
    // Null for the user's personal pantry
    @EncodeDefault val householdId: String? = null,
    // "fridge", "freezer" or "dry"
    val storage: String,
    val name: String,
    val quantity: Double,
    // Null for a count ("3 eggs")
    @EncodeDefault val unit: String? = null,
    // Best before, "YYYY-MM-DD"
    @EncodeDefault val expiresOn: String? = null
)

@Serializable
data class CreateStockItemRequest(
    // Made on the device, so an item added offline keeps its ID, and a retry doesn't add it twice
    val id: String? = null,
    // Omit for the personal pantry
    val householdId: String? = null,
    val storage: String,
    val name: String,
    val quantity: Double = 1.0,
    val unit: String? = null,
    val expiresOn: String? = null
)

// Missing fields are left as they are. unit "" removes the unit, expiresOn "" removes the date.
@Serializable
data class UpdateStockItemRequest(
    val name: String? = null,
    val quantity: Double? = null,
    val unit: String? = null,
    val storage: String? = null,
    val expiresOn: String? = null
)
