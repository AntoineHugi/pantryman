package org.pantry.plugins

import io.ktor.http.HttpStatusCode
import io.ktor.server.application.*
import io.ktor.server.auth.*
import io.ktor.server.plugins.NotFoundException
import io.ktor.server.request.receive
import io.ktor.server.response.*
import io.ktor.server.routing.*
import org.koin.ktor.ext.inject
import org.pantry.models.CreateStockItemRequest
import org.pantry.models.StockItem
import org.pantry.models.UpdateStockItemRequest
import org.pantry.repositories.PantryScope
import org.pantry.services.HouseholdService
import org.pantry.services.StockService
import java.util.UUID

// The Pantry (stock items): a household's (any member can change them), or the user's own
fun Application.stockApi() {
    val stockService by inject<StockService>()
    val householdService by inject<HouseholdService>()

    // No householdId: the user's personal pantry
    fun ApplicationCall.requireScope(rawHouseholdId: String?): PantryScope {
        if (rawHouseholdId.isNullOrEmpty()) return PantryScope.Personal(userId)
        val householdId = try {
            UUID.fromString(rawHouseholdId)
        } catch (e: IllegalArgumentException) {
            throw IllegalArgumentException("Invalid householdId")
        }
        if (!householdService.isMember(householdId, userId)) throw ForbiddenException("You are not a member of this household")
        return PantryScope.Household(householdId)
    }

    fun ApplicationCall.canUse(scope: PantryScope): Boolean = when (scope) {
        is PantryScope.Personal -> scope.userId == userId
        is PantryScope.Household -> householdService.isMember(scope.householdId, userId)
    }

    // Someone else's item looks like an unknown one
    fun ApplicationCall.requireItem(): StockItem {
        val (scope, item) = stockService.get(uuidParameter("itemId")) ?: throw NotFoundException("Item not found")
        if (!canUse(scope)) throw NotFoundException("Item not found")
        return item
    }

    routing {
        authenticate("auth-jwt") {
            route("/stock-items") {
                // ?householdId=... for a household's pantry
                get {
                    call.respond(stockService.getAll(call.requireScope(call.request.queryParameters["householdId"])))
                }
                post {
                    val request = call.receive<CreateStockItemRequest>()
                    val scope = call.requireScope(request.householdId)
                    call.respond(HttpStatusCode.Created, stockService.create(scope, request))
                }
                route("/{itemId}") {
                    patch {
                        val item = call.requireItem()
                        val request = call.receive<UpdateStockItemRequest>()
                        call.respond(stockService.update(item, request) ?: throw NotFoundException("Item not found"))
                    }
                    delete {
                        val item = call.requireItem()
                        stockService.delete(UUID.fromString(item.id))
                        call.respond(HttpStatusCode.NoContent)
                    }
                }
            }
        }
    }
}
