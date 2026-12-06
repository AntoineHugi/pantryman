package org.pantry.models

import kotlinx.serialization.Serializable

@Serializable
data class CreateMealPlanRequest(
    // "2026-10-20"
    val startDate: String,
    val days: Int = 7,
    // Omit for a personal plan
    val householdId: String? = null,
    // Servings for a meal that comes without any; only older apps send it
    val people: Int = 2,
    // Made by the app, so a plan created offline keeps its ID; sending it again returns the same plan
    val id: String? = null
)

@Serializable
data class AddDayRequest(
    // The day being added. Sending it again once it's in the plan changes nothing. Older apps don't send it.
    val date: String? = null
)

@Serializable
data class MealSlot(
    // "2026-10-20"
    val date: String,
    // "lunch" or "dinner"
    val meal: String
)

@Serializable
data class SetMealRequest(
    // Either a recipe or free text
    val recipeId: String? = null,
    val text: String? = null,
    // Defaults to the plan's people
    val servings: Int? = null,
    // Set when a removed meal is put back. Otherwise a new recipe isn't on the list, and the same
    // recipe stays as it was.
    val onList: Boolean? = null
)

@Serializable
data class MoveMealRequest(
    val from: MealSlot,
    // If a meal is already there, the two swap places
    val to: MealSlot
)

@Serializable
data class MealPlanEntry(
    val date: String,
    val meal: String,
    // Null for a free-text meal
    val recipeId: String?,
    // The recipe's name or the free text, so older apps can show free-text meals
    val recipeName: String,
    val servings: Int,
    // Already on the plan's grocery list
    val onList: Boolean
)

@Serializable
data class MealPlan(
    val id: String,
    // The owner; any member of the household can edit a shared plan
    val userId: String,
    val householdId: String?,
    val startDate: String,
    // The last day, included
    val endDate: String,
    val days: Int,
    val people: Int,
    // The list made on confirming; null before that, or once the list is deleted
    val listId: String?,
    val entries: List<MealPlanEntry>
)

@Serializable
data class ConfirmMealPlanResponse(
    val plan: MealPlan,
    val list: GroceryList
)
