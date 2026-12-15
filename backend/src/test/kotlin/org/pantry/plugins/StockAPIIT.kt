package org.pantry.plugins

import com.auth0.jwt.JWT
import com.auth0.jwt.algorithms.Algorithm
import io.ktor.client.call.*
import io.ktor.client.request.*
import io.ktor.client.statement.HttpResponse
import io.ktor.http.*
import io.ktor.serialization.kotlinx.json.*
import io.ktor.server.application.*
import io.ktor.server.config.MapApplicationConfig
import io.ktor.server.plugins.contentnegotiation.ContentNegotiation
import io.ktor.server.testing.ApplicationTestBuilder
import io.ktor.server.testing.testApplication
import kotlinx.serialization.json.Json
import org.jetbrains.exposed.sql.Database
import org.jetbrains.exposed.sql.SchemaUtils
import org.jetbrains.exposed.sql.deleteAll
import org.jetbrains.exposed.sql.transactions.transaction
import org.junit.jupiter.api.BeforeEach
import org.junit.jupiter.api.Test
import org.junit.jupiter.api.extension.RegisterExtension
import org.koin.dsl.module
import org.koin.test.KoinTest
import org.koin.test.junit5.KoinTestExtension
import org.pantry.models.*
import org.pantry.postgres.tables.*
import org.pantry.repositories.*
import org.pantry.services.*
import java.util.Date
import java.util.UUID
import kotlin.test.assertEquals
import kotlin.test.assertNull
import kotlin.test.assertTrue

class StockAPIIT : KoinTest {

    @JvmField
    @RegisterExtension
    val koinTestExtension = KoinTestExtension.create {
        modules(
            module {
                single { HouseholdRepository() }
                single { HouseholdService(get()) }
                single { StockRepository() }
                single { StockService(get()) }
            })
    }

    private val alice = UUID.randomUUID()
    private val bob = UUID.randomUUID()
    private val eve = UUID.randomUUID()

    @BeforeEach
    fun setupDatabase() {
        Database.connect(url = "jdbc:h2:mem:stock;DB_CLOSE_DELAY=-1;", driver = "org.h2.Driver")
        transaction {
            SchemaUtils.create(
                UserTable, HouseholdTable, HouseholdMemberTable, GroceryListTable, ItemTable, RecipeTable,
                RecipeIngredientTable, RecipeStepTable, RecipeTagTable, RecipeSaveTable, MealPlanTable, MealPlanEntryTable, StockItemTable
            )
            listOf(StockItemTable, MealPlanEntryTable, MealPlanTable, RecipeSaveTable, RecipeTagTable, RecipeStepTable, RecipeIngredientTable,
                RecipeTable, ItemTable, GroceryListTable, HouseholdMemberTable, HouseholdTable, UserTable).forEach { it.deleteAll() }
        }
        listOf(alice, bob, eve).forEach { UserRepository().create(it, "$it@example.com", "hash", UUID.randomUUID()) }
    }

    private fun token(userId: UUID): String = JWT.create()
        .withAudience("test-audience")
        .withIssuer("test-issuer")
        .withClaim("userId", userId.toString())
        .withExpiresAt(Date(System.currentTimeMillis() + 60000))
        .sign(Algorithm.HMAC256("test-secret-key-for-testing-only"))

    private fun ApplicationTestBuilder.setupTestApplication() {
        environment {
            config = MapApplicationConfig(
                "jwt.secret" to "test-secret-key-for-testing-only",
                "jwt.issuer" to "test-issuer",
                "jwt.audience" to "test-audience"
            )
        }
        application {
            install(ContentNegotiation) {
                json(Json { ignoreUnknownKeys = true })
            }
            configureStatusPages()
            configureSecurity()
            configureRateLimiting()
            householdsApi()
            stockApi()
        }
    }

    private val ApplicationTestBuilder.jsonClient
        get() = createClient {
            install(io.ktor.client.plugins.contentnegotiation.ContentNegotiation) { json() }
        }

    private suspend fun ApplicationTestBuilder.add(user: UUID, request: CreateStockItemRequest): HttpResponse =
        jsonClient.post("/stock-items") {
            contentType(ContentType.Application.Json)
            bearerAuth(token(user))
            setBody(request)
        }

    private suspend fun ApplicationTestBuilder.patch(user: UUID, itemId: String, request: UpdateStockItemRequest): HttpResponse =
        jsonClient.patch("/stock-items/$itemId") {
            contentType(ContentType.Application.Json)
            bearerAuth(token(user))
            setBody(request)
        }

    private suspend fun ApplicationTestBuilder.stock(user: UUID, householdId: String? = null): List<StockItem> =
        jsonClient.get("/stock-items" + (householdId?.let { "?householdId=$it" } ?: "")) { bearerAuth(token(user)) }.body()

    private suspend fun ApplicationTestBuilder.household(withBob: Boolean = true): Household {
        val household: Household = jsonClient.post("/households") {
            contentType(ContentType.Application.Json)
            bearerAuth(token(alice))
            setBody(CreateHouseholdRequest("Home"))
        }.body()
        if (withBob) {
            jsonClient.post("/households/join") {
                contentType(ContentType.Application.Json)
                bearerAuth(token(bob))
                setBody(JoinHouseholdRequest(household.inviteCode))
            }
        }
        return household
    }

    @Test
    fun `a personal pantry belongs to the user, a household's to every member`() = testApplication {
        setupTestApplication()
        val home = household()
        val milk: StockItem = add(alice, CreateStockItemRequest(storage = "fridge", name = "milk", quantity = 2.0, unit = "l")).body()
        val peas: StockItem = add(bob, CreateStockItemRequest(householdId = home.id, storage = "freezer", name = "peas")).body()

        assertEquals(listOf("milk"), stock(alice).map { it.name })
        assertTrue(stock(bob).isEmpty())
        assertEquals(listOf("peas"), stock(alice, home.id).map { it.name })

        // Outsiders can't read, add, change or delete
        assertEquals(HttpStatusCode.Forbidden, jsonClient.get("/stock-items?householdId=${home.id}") { bearerAuth(token(eve)) }.status)
        assertEquals(HttpStatusCode.Forbidden, add(eve, CreateStockItemRequest(householdId = home.id, storage = "dry", name = "rice")).status)
        assertEquals(HttpStatusCode.NotFound, patch(eve, peas.id, UpdateStockItemRequest(quantity = 9.0)).status)
        assertEquals(HttpStatusCode.NotFound, jsonClient.delete("/stock-items/${peas.id}") { bearerAuth(token(eve)) }.status)
        // A member can't touch another member's personal pantry
        assertEquals(HttpStatusCode.NotFound, patch(bob, milk.id, UpdateStockItemRequest(quantity = 9.0)).status)
        assertEquals(HttpStatusCode.NotFound, jsonClient.delete("/stock-items/${milk.id}") { bearerAuth(token(bob)) }.status)

        assertEquals(HttpStatusCode.NoContent, jsonClient.delete("/stock-items/${peas.id}") { bearerAuth(token(alice)) }.status)
        assertTrue(stock(bob, home.id).isEmpty())
        assertEquals(listOf(2.0), stock(alice).map { it.quantity })
    }

    @Test
    fun `an item made on the device keeps its ID, and sending it twice adds it once`() = testApplication {
        setupTestApplication()
        val id = UUID.randomUUID().toString()
        val request = CreateStockItemRequest(id = id, storage = "dry", name = "Rice", quantity = 1.0, unit = "kg", expiresOn = "2027-03-01")

        val first: StockItem = add(alice, request).body()
        assertEquals(HttpStatusCode.Created, add(alice, request).status)

        assertEquals(id, first.id)
        assertEquals(listOf("Rice 1.0 kg 2027-03-01 dry"), stock(alice).map { "${it.name} ${it.quantity} ${it.unit} ${it.expiresOn} ${it.storage}" })
        // Someone else's ID is refused, not returned
        assertEquals(HttpStatusCode.BadRequest, add(bob, request).status)
        assertTrue(stock(bob).isEmpty())
    }

    @Test
    fun `bad input is refused`() = testApplication {
        setupTestApplication()
        assertEquals(HttpStatusCode.BadRequest, add(alice, CreateStockItemRequest(storage = "cellar", name = "wine")).status)
        assertEquals(HttpStatusCode.BadRequest, add(alice, CreateStockItemRequest(storage = "dry", name = "  ")).status)
        assertEquals(HttpStatusCode.BadRequest, add(alice, CreateStockItemRequest(storage = "dry", name = "rice", quantity = 0.0)).status)
        assertEquals(HttpStatusCode.BadRequest, add(alice, CreateStockItemRequest(storage = "dry", name = "rice", unit = "bags")).status)
        assertEquals(HttpStatusCode.BadRequest, add(alice, CreateStockItemRequest(storage = "dry", name = "rice", expiresOn = "31.12.2026")).status)
        assertEquals(HttpStatusCode.BadRequest, add(alice, CreateStockItemRequest(id = "nope", storage = "dry", name = "rice")).status)
        assertTrue(stock(alice).isEmpty())
    }

    @Test
    fun `an update changes only what it names, and moves items between storage spaces`() = testApplication {
        setupTestApplication()
        val mince: StockItem = add(alice, CreateStockItemRequest(storage = "fridge", name = "mince", quantity = 500.0, unit = "g", expiresOn = "2026-12-20")).body()

        val moved: StockItem = patch(alice, mince.id, UpdateStockItemRequest(storage = "freezer")).body()
        assertEquals(StockItem(mince.id, null, "freezer", "mince", 500.0, "g", "2026-12-20"), moved)

        val changed: StockItem = patch(alice, mince.id, UpdateStockItemRequest(quantity = 250.0, expiresOn = "", unit = "")).body()
        assertEquals(250.0, changed.quantity)
        assertNull(changed.unit)
        assertNull(changed.expiresOn)
        assertEquals("freezer", changed.storage)

        assertEquals(HttpStatusCode.BadRequest, patch(alice, mince.id, UpdateStockItemRequest(storage = "cellar")).status)
        assertEquals(HttpStatusCode.NotFound, patch(alice, UUID.randomUUID().toString(), UpdateStockItemRequest(quantity = 1.0)).status)
    }

    @Test
    fun `when the last member leaves, the household's pantry becomes theirs`() = testApplication {
        setupTestApplication()
        val home = household(withBob = false)
        add(alice, CreateStockItemRequest(householdId = home.id, storage = "dry", name = "flour", quantity = 1.0, unit = "kg"))

        jsonClient.post("/households/${home.id}/leave") { bearerAuth(token(alice)) }

        assertEquals(listOf("flour"), stock(alice).map { it.name })
    }

    @Test
    fun `when another member stays, the pantry stays with the household`() = testApplication {
        setupTestApplication()
        val home = household()
        add(alice, CreateStockItemRequest(householdId = home.id, storage = "dry", name = "flour"))

        jsonClient.post("/households/${home.id}/leave") { bearerAuth(token(alice)) }

        assertTrue(stock(alice).isEmpty())
        assertEquals(listOf("flour"), stock(bob, home.id).map { it.name })
    }
}
