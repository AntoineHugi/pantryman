package org.pantry.plugins

import io.ktor.http.HttpStatusCode
import io.ktor.server.application.*
import io.ktor.server.auth.*
import io.ktor.server.plugins.NotFoundException
import io.ktor.server.request.receive
import io.ktor.server.response.*
import io.ktor.server.routing.*
import kotlinx.serialization.SerializationException
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import org.koin.ktor.ext.inject
import org.pantry.models.RecipeSharingRequest
import org.pantry.models.RecipeInput
import org.pantry.services.RecipeService
import java.util.UUID

private val importJson = Json { ignoreUnknownKeys = true }

// A recipe file holds one recipe (an object) or several (an array)
private fun parseRecipeFile(body: JsonElement): List<RecipeInput> {
    val elements = if (body is JsonArray) body else listOf(body)
    return elements.mapIndexed { index, element ->
        try {
            importJson.decodeFromJsonElement(RecipeInput.serializer(), element)
        } catch (e: SerializationException) {
            // Missing fields, or e.g. a string where a number was expected
            val label = if (elements.size == 1) "The recipe" else "Recipe number ${index + 1}"
            throw IllegalArgumentException("$label doesn't match the recipe format: ${e.message}")
        }
    }
}

fun Application.recipesApi() {
    val recipeService by inject<RecipeService>()

    // The owner and household members can change a recipe; anyone else gets a 403 (or 404 if they can't see it)
    fun ApplicationCall.requireEditableRecipe(): UUID {
        val id = uuidParameter("recipeId")
        if (recipeService.canEdit(id, userId)) return id
        recipeService.get(id, userId) ?: throw NotFoundException("Recipe not found")
        throw ForbiddenException("Only members of the recipe's household can change it")
    }

    // ?householdId=<id>, or ?householdId= (empty) for personal. Missing: the user's first household.
    fun ApplicationCall.targetScope() = recipeService.scopeFor(request.queryParameters["householdId"], userId)

    // For saving and copying, a missing householdId means personal
    fun ApplicationCall.saveScope() = recipeService.scopeFor(request.queryParameters["householdId"] ?: "", userId)

    routing {
        authenticate("auth-jwt") {
            route("/recipes") {
                get {
                    call.respond(recipeService.getAll(call.userId))
                }
                // Other households' public recipes
                get("/discover") {
                    call.respond(recipeService.discover(call.userId))
                }
                post {
                    val request = call.receive<RecipeInput>()
                    val isPublic = call.request.queryParameters["public"] == "true"
                    call.respond(HttpStatusCode.Created, recipeService.create(request, call.userId, call.targetScope(), isPublic))
                }
                post("/import") {
                    val scope = call.targetScope()
                    val recipes = parseRecipeFile(call.receive<JsonElement>())
                    call.respond(recipeService.import(recipes, call.userId, scope))
                }
                route("/{recipeId}") {
                    get {
                        val recipe = recipeService.get(call.uuidParameter("recipeId"), call.userId)
                            ?: throw NotFoundException("Recipe not found")
                        call.respond(recipe)
                    }
                    put {
                        val id = call.requireEditableRecipe()
                        val request = call.receive<RecipeInput>()
                        call.respond(recipeService.update(id, request, call.userId))
                    }
                    delete {
                        recipeService.delete(call.requireEditableRecipe())
                        call.respond(HttpStatusCode.NoContent)
                    }
                    put("/sharing") {
                        val id = call.requireEditableRecipe()
                        val request = call.receive<RecipeSharingRequest>()
                        call.respond(recipeService.setSharing(id, request.householdId, request.isPublic, call.userId))
                    }
                    // Saved from Discover to ?householdId= (empty or missing: personal)
                    put("/save") {
                        call.respond(recipeService.save(call.uuidParameter("recipeId"), call.saveScope(), call.userId))
                    }
                    delete("/save") {
                        recipeService.unsave(call.uuidParameter("recipeId"), call.saveScope(), call.userId)
                        call.respond(HttpStatusCode.NoContent)
                    }
                    // A private copy for ?householdId=, e.g. of a saved recipe its owner deleted
                    post("/copy") {
                        call.respond(HttpStatusCode.Created, recipeService.copy(call.uuidParameter("recipeId"), call.saveScope(), call.userId))
                    }
                }
            }
        }
    }
}
