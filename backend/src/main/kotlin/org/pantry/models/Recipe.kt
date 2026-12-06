package org.pantry.models

import kotlinx.serialization.EncodeDefault
import kotlinx.serialization.ExperimentalSerializationApi
import kotlinx.serialization.Serializable

// The format of docs/recipe-format.md: used to create, update and import recipes
@Serializable
data class RecipeInput(
    val formatVersion: Int = 1,
    val name: String,
    val servings: Int,
    val description: String? = null,
    val prepMinutes: Int? = null,
    val cookMinutes: Int? = null,
    val tags: List<String> = emptyList(),
    val sourceUrl: String? = null,
    val ingredients: List<RecipeIngredient>,
    val steps: List<String> = emptyList(),
    val notes: String? = null
)

// Defaults make fields optional in requests; @EncodeDefault still sends them in responses
// (the app's Json doesn't encode defaults), so clients always get every field
@OptIn(ExperimentalSerializationApi::class)
@Serializable
data class RecipeIngredient(
    val name: String,
    // Null for "salt to taste"
    @EncodeDefault val amount: Double? = null,
    // Null for a count ("2 eggs"); otherwise one of RecipeService.UNITS
    @EncodeDefault val unit: String? = null,
    @EncodeDefault val note: String? = null,
    @EncodeDefault val section: String? = null,
    @EncodeDefault val optional: Boolean = false
)

@Serializable
data class Recipe(
    val id: String,
    // Null once they've deleted their account. Older apps let only this user edit it.
    val createdBy: String?,
    // The owner (creator, or who took over when they left the household) and household members can edit it
    val ownerId: String,
    // Null for a personal recipe
    val householdId: String?,
    // Shown in everyone's Discover tab
    val isPublic: Boolean,
    // The user can edit or delete it (owner or household member)
    val canEdit: Boolean,
    // Saved from Discover by these households of the user's, or by the user for their personal recipes
    val savedHouseholdIds: List<String>,
    val savedPersonally: Boolean,
    // Set when its owner has deleted it: those who saved it can still use it, or save a copy, until then
    val availableUntil: String?,
    val name: String,
    val servings: Int,
    val description: String?,
    val prepMinutes: Int?,
    val cookMinutes: Int?,
    val tags: List<String>,
    val sourceUrl: String?,
    val ingredients: List<RecipeIngredient>,
    val steps: List<String>,
    val notes: String?
)

// For the recipes page: everything but the ingredients and steps
@Serializable
data class RecipeSummary(
    val id: String,
    val createdBy: String?,
    // The owner (creator, or who took over when they left the household) and household members can edit it
    val ownerId: String,
    // Null for a personal recipe
    val householdId: String?,
    // Shown in everyone's Discover tab
    val isPublic: Boolean,
    // The user can edit or delete it (owner or household member)
    val canEdit: Boolean,
    // Saved from Discover by these households of the user's, or by the user for their personal recipes
    val savedHouseholdIds: List<String>,
    val savedPersonally: Boolean,
    // Set when its owner has deleted it: those who saved it can still use it, or save a copy, until then
    val availableUntil: String?,
    val name: String,
    val servings: Int,
    val description: String?,
    val prepMinutes: Int?,
    val cookMinutes: Int?,
    val tags: List<String>
)

@Serializable
data class RecipeImportResponse(
    val imported: List<RecipeSummary>,
    // Names of recipes the user had already added (same name), so importing a file twice is harmless
    val skipped: List<String>
)

@Serializable
data class RecipeSharingRequest(
    // Null makes it personal. Only the owner can change it.
    val householdId: String? = null,
    val isPublic: Boolean
)
