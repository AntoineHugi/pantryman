package org.pantry.plugins

import com.auth0.jwt.JWT
import com.auth0.jwt.algorithms.Algorithm
import io.ktor.client.call.*
import io.ktor.client.request.*
import io.ktor.client.statement.HttpResponse
import io.ktor.client.statement.bodyAsText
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
import org.jetbrains.exposed.sql.selectAll
import org.jetbrains.exposed.sql.transactions.transaction
import org.junit.jupiter.api.BeforeEach
import org.junit.jupiter.api.Test
import org.junit.jupiter.api.extension.RegisterExtension
import org.koin.dsl.module
import org.koin.test.KoinTest
import org.koin.test.junit5.KoinTestExtension
import org.pantry.models.Recipe
import org.pantry.models.RecipeImportResponse
import org.pantry.models.RecipeIngredient
import org.pantry.models.RecipeInput
import org.pantry.models.RecipeSharingRequest
import org.pantry.models.RecipeSummary
import org.pantry.postgres.tables.GroceryListTable
import org.pantry.postgres.tables.HouseholdMemberTable
import org.pantry.postgres.tables.HouseholdTable
import org.pantry.postgres.tables.MealPlanEntryTable
import org.pantry.postgres.tables.MealPlanTable
import org.pantry.postgres.tables.RecipeSaveTable
import org.pantry.postgres.tables.StockItemTable
import org.pantry.postgres.tables.RecipeIngredientTable
import org.pantry.postgres.tables.RecipeStepTable
import org.pantry.postgres.tables.RecipeTable
import org.pantry.postgres.tables.RecipeTagTable
import org.pantry.postgres.tables.UserTable
import org.pantry.repositories.HouseholdRepository
import org.pantry.repositories.MealPlanRepository
import org.pantry.repositories.PlannedMeal
import org.pantry.repositories.RecipeRepository
import java.time.Duration
import java.time.Instant
import java.time.LocalDate
import org.pantry.repositories.UserRepository
import org.pantry.services.RecipeService
import java.util.Date
import java.util.UUID
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue

class RecipeAPIIT : KoinTest {

    @JvmField
    @RegisterExtension
    val koinTestExtension = KoinTestExtension.create {
        modules(
            module {
                single { RecipeRepository() }
                single { RecipeService(get()) }
            })
    }

    private val alice = UUID.randomUUID()
    private val bob = UUID.randomUUID()
    private val eve = UUID.randomUUID()

    // A household of the given users, the first one its owner
    private fun household(vararg members: UUID): UUID {
        val id = UUID.randomUUID()
        val households = HouseholdRepository()
        households.create(id, "Home", id.toString().take(8), Instant.now().plusSeconds(3600), members.first())
        members.drop(1).forEach { households.addMember(id, it) }
        return id
    }

    @BeforeEach
    fun setupDatabase() {
        Database.connect(
            url = "jdbc:h2:mem:recipes;DB_CLOSE_DELAY=-1;",
            driver = "org.h2.Driver"
        )
        transaction {
            SchemaUtils.create(
                UserTable, HouseholdTable, HouseholdMemberTable, GroceryListTable, RecipeTable, RecipeIngredientTable,
                RecipeStepTable, RecipeTagTable, RecipeSaveTable, MealPlanTable, MealPlanEntryTable, StockItemTable
            )
            listOf(MealPlanEntryTable, MealPlanTable, RecipeSaveTable, RecipeTagTable, RecipeStepTable, RecipeIngredientTable,
                RecipeTable, GroceryListTable, HouseholdMemberTable, HouseholdTable, UserTable).forEach { it.deleteAll() }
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
                // Like Application.kt: defaults aren't encoded, unlike Ktor's default Json
                json(Json { ignoreUnknownKeys = true })
            }
            configureStatusPages()
            configureSecurity()
            recipesApi()
        }
    }

    private val ApplicationTestBuilder.jsonClient
        get() = createClient {
            install(io.ktor.client.plugins.contentnegotiation.ContentNegotiation) { json() }
        }

    private fun recipe(name: String = "Spaghetti Bolognese") = RecipeInput(
        name = name,
        servings = 4,
        tags = listOf("Pasta", "beef"),
        ingredients = listOf(
            RecipeIngredient(name = "minced beef", amount = 500.0, unit = "g", note = "or half pork"),
            RecipeIngredient(name = "Onion", amount = 1.0),
            RecipeIngredient(name = "salt"),
            RecipeIngredient(name = "parmesan", amount = 50.0, unit = "g", section = "To serve", optional = true)
        ),
        steps = listOf("Brown the beef.", "Simmer for an hour.")
    )

    // query: e.g. "householdId=...&public=true"
    private suspend fun ApplicationTestBuilder.create(user: UUID, input: RecipeInput = recipe(), query: String = ""): HttpResponse =
        jsonClient.post("/recipes?$query") {
            contentType(ContentType.Application.Json)
            bearerAuth(token(user))
            setBody(input)
        }

    private suspend fun ApplicationTestBuilder.import(user: UUID, json: String): HttpResponse =
        jsonClient.post("/recipes/import") {
            contentType(ContentType.Application.Json)
            bearerAuth(token(user))
            setBody(json)
        }

    @Test
    fun `create stores the recipe and normalizes it`() = testApplication {
        setupTestApplication()

        val response = create(alice)

        assertEquals(HttpStatusCode.Created, response.status)
        val created: Recipe = response.body()
        assertEquals(alice.toString(), created.createdBy)
        assertEquals(alice.toString(), created.ownerId)
        // No household: personal, and private until made public
        assertNull(created.householdId)
        assertFalse(created.isPublic)
        assertTrue(created.canEdit)
        assertEquals(listOf("beef", "pasta"), created.tags)
        assertEquals(listOf("minced beef", "onion", "salt", "parmesan"), created.ingredients.map { it.name })
        assertEquals(500.0, created.ingredients[0].amount)
        assertNull(created.ingredients[2].amount)
        assertEquals("To serve", created.ingredients[3].section)
        assertTrue(created.ingredients[3].optional)
        assertEquals(listOf("Brown the beef.", "Simmer for an hour."), created.steps)

        val fetched: Recipe = jsonClient.get("/recipes/${created.id}") { bearerAuth(token(alice)) }.body()
        assertEquals(created, fetched)
    }

    @Test
    fun `users see their own and their households' recipes, in alphabetical order`() = testApplication {
        setupTestApplication()
        val home = household(alice, bob)
        create(alice, recipe("lasagna"))
        create(bob, recipe("Chicken Curry"), "householdId=")
        create(eve, recipe("Eve's soup"))

        val bobs: List<RecipeSummary> = jsonClient.get("/recipes") { bearerAuth(token(bob)) }.body()
        val eves: List<RecipeSummary> = jsonClient.get("/recipes") { bearerAuth(token(eve)) }.body()

        // Alice's went to her household (older apps don't say where); Bob's own personal one too
        assertEquals(listOf("Chicken Curry", "lasagna"), bobs.map { it.name })
        assertEquals(home.toString(), bobs[1].householdId)
        assertEquals(listOf("beef", "pasta"), bobs[0].tags)
        assertEquals(listOf("Eve's soup"), eves.map { it.name })
    }

    @Test
    fun `household members can edit its recipes, and only members can create recipes in it`() = testApplication {
        setupTestApplication()
        val home = household(alice, bob)
        val created: Recipe = create(alice, query = "householdId=$home").body()

        val update = jsonClient.put("/recipes/${created.id}") {
            contentType(ContentType.Application.Json)
            bearerAuth(token(bob))
            setBody(recipe("Bob's Bolognese"))
        }
        assertEquals(HttpStatusCode.OK, update.status)
        assertTrue(update.body<Recipe>().canEdit)

        assertEquals(HttpStatusCode.Forbidden, create(eve, query = "householdId=$home").status)
        assertEquals(HttpStatusCode.NotFound, jsonClient.get("/recipes/${created.id}") { bearerAuth(token(eve)) }.status)
    }

    @Test
    fun `responses include empty and null fields`() = testApplication {
        setupTestApplication()
        val created: Recipe = create(alice, recipe().copy(tags = emptyList())).body()

        val summaries = jsonClient.get("/recipes") { bearerAuth(token(alice)) }.bodyAsText()
        assertTrue(summaries.contains("\"tags\":[]") && summaries.contains("\"description\":null"), summaries)
        val detail = jsonClient.get("/recipes/${created.id}") { bearerAuth(token(alice)) }.bodyAsText()
        assertTrue(detail.contains("\"amount\":null") && detail.contains("\"optional\":false"), detail)
    }

    @Test
    fun `others can't see a private recipe, and can read but not change a public one`() = testApplication {
        setupTestApplication()
        val created: Recipe = create(alice).body()

        assertEquals(HttpStatusCode.NotFound, jsonClient.get("/recipes/${created.id}") { bearerAuth(token(bob)) }.status)
        assertEquals(HttpStatusCode.NotFound, jsonClient.delete("/recipes/${created.id}") { bearerAuth(token(bob)) }.status)

        setSharing(alice, created.id, RecipeSharingRequest(null, isPublic = true))
        val read = jsonClient.get("/recipes/${created.id}") { bearerAuth(token(bob)) }
        assertEquals(HttpStatusCode.OK, read.status)
        assertFalse(read.body<Recipe>().canEdit)

        val update = jsonClient.put("/recipes/${created.id}") {
            contentType(ContentType.Application.Json)
            bearerAuth(token(bob))
            setBody(recipe("Hijacked"))
        }
        assertEquals(HttpStatusCode.Forbidden, update.status)
        assertEquals(HttpStatusCode.Forbidden, jsonClient.delete("/recipes/${created.id}") { bearerAuth(token(bob)) }.status)
        assertEquals(HttpStatusCode.Forbidden, setSharing(bob, created.id, RecipeSharingRequest(null, isPublic = false)).status)

        val unchanged: Recipe = jsonClient.get("/recipes/${created.id}") { bearerAuth(token(alice)) }.body()
        assertEquals("Spaghetti Bolognese", unchanged.name)
    }

    @Test
    fun `creator can update and delete their recipe`() = testApplication {
        setupTestApplication()
        val created: Recipe = create(alice).body()

        val update = jsonClient.put("/recipes/${created.id}") {
            contentType(ContentType.Application.Json)
            bearerAuth(token(alice))
            setBody(recipe("Bolognese").copy(ingredients = listOf(RecipeIngredient("spaghetti", 400.0, "g")), steps = emptyList()))
        }
        assertEquals(HttpStatusCode.OK, update.status)
        val updated: Recipe = update.body()
        assertEquals("Bolognese", updated.name)
        assertEquals(listOf("spaghetti"), updated.ingredients.map { it.name })
        assertTrue(updated.steps.isEmpty())

        assertEquals(HttpStatusCode.NoContent, jsonClient.delete("/recipes/${created.id}") { bearerAuth(token(alice)) }.status)
        assertEquals(HttpStatusCode.NotFound, jsonClient.get("/recipes/${created.id}") { bearerAuth(token(alice)) }.status)
        // The ingredients went with it
        assertEquals(0L, transaction { RecipeIngredientTable.selectAll().count() })
    }

    @Test
    fun `unknown recipe returns 404 and requests without a token 401`() = testApplication {
        setupTestApplication()

        assertEquals(HttpStatusCode.NotFound, jsonClient.get("/recipes/${UUID.randomUUID()}") { bearerAuth(token(alice)) }.status)
        assertEquals(HttpStatusCode.Unauthorized, jsonClient.get("/recipes").status)
    }

    @Test
    fun `invalid recipe returns 400 with the reason`() = testApplication {
        setupTestApplication()

        val response = create(alice, recipe().copy(ingredients = listOf(RecipeIngredient("flour", 200.0, "grams"))))

        assertEquals(HttpStatusCode.BadRequest, response.status)
        assertTrue(response.bodyAsText().contains("Ingredient 1: Unknown unit"))
    }

    @Test
    fun `a household's recipe stays with it when its creator deletes their account`() = testApplication {
        setupTestApplication()
        val home = household(alice, bob)
        val shared: Recipe = create(alice, query = "householdId=$home").body()
        val personal: Recipe = create(alice, query = "householdId=").body()

        HouseholdRepository().removeMemberFromAll(alice)
        UserRepository().delete(alice)

        val fetched: Recipe = jsonClient.get("/recipes/${shared.id}") { bearerAuth(token(bob)) }.body()
        assertNull(fetched.createdBy)
        assertEquals(bob.toString(), fetched.ownerId)
        assertTrue(fetched.canEdit)
        // Personal recipes go with the account
        assertNull(RecipeRepository().get(UUID.fromString(personal.id)))
    }

    @Test
    fun `when the last member leaves, the household's recipes and saves become theirs`() = testApplication {
        setupTestApplication()
        val home = household(alice)
        val own: Recipe = create(alice, query = "householdId=$home").body()
        val bobs: Recipe = create(bob, query = "public=true").body()
        save(alice, bobs.id, home)

        HouseholdRepository().removeMember(home, alice)

        val mine: List<RecipeSummary> = jsonClient.get("/recipes") { bearerAuth(token(alice)) }.body()
        assertEquals(setOf(own.id, bobs.id), mine.map { it.id }.toSet())
        assertTrue(mine.single { it.id == bobs.id }.savedPersonally)
        assertNull(mine.single { it.id == own.id }.householdId)
    }

    @Test
    fun `any member can make it public, only the owner can move it`() = testApplication {
        setupTestApplication()
        val home = household(alice, bob)
        val other = household(alice)
        val created: Recipe = create(alice, query = "householdId=$home").body()

        val madePublic = setSharing(bob, created.id, RecipeSharingRequest(home.toString(), isPublic = true))
        assertEquals(HttpStatusCode.OK, madePublic.status)
        assertTrue(madePublic.body<Recipe>().isPublic)

        assertEquals(HttpStatusCode.Forbidden, setSharing(bob, created.id, RecipeSharingRequest(null, isPublic = true)).status)
        assertEquals(HttpStatusCode.Forbidden, setSharing(alice, created.id, RecipeSharingRequest(UUID.randomUUID().toString(), isPublic = true)).status)

        val moved: Recipe = setSharing(alice, created.id, RecipeSharingRequest(other.toString(), isPublic = false)).body()
        assertEquals(other.toString(), moved.householdId)
        assertEquals(HttpStatusCode.NotFound, jsonClient.get("/recipes/${created.id}") { bearerAuth(token(bob)) }.status)
    }

    @Test
    fun `discover shows other households' public recipes, which can be saved to a household`() = testApplication {
        setupTestApplication()
        val home = household(bob, eve)
        val public: Recipe = create(alice, recipe("Pancakes"), "public=true").body()
        create(alice, recipe("Secret"))
        create(bob, recipe("Bob's public"), "householdId=$home&public=true")

        val discovered: List<RecipeSummary> = jsonClient.get("/recipes/discover") { bearerAuth(token(bob)) }.body()
        assertEquals(listOf("Pancakes"), discovered.map { it.name })
        // Not your own
        assertEquals(listOf("Bob's public"), jsonClient.get("/recipes/discover") { bearerAuth(token(alice)) }.body<List<RecipeSummary>>().map { it.name })

        val saved = save(bob, public.id, home)
        assertEquals(HttpStatusCode.OK, saved.status)
        assertEquals(listOf(home.toString()), saved.body<Recipe>().savedHouseholdIds)
        // Saving twice is harmless; a household that isn't yours is refused
        assertEquals(HttpStatusCode.OK, save(bob, public.id, home).status)
        assertEquals(HttpStatusCode.Forbidden, save(alice, public.id, home).status)

        // Eve shares Bob's household, so she has it too, read-only
        val eves: List<RecipeSummary> = jsonClient.get("/recipes") { bearerAuth(token(eve)) }.body()
        assertEquals(listOf("Bob's public", "Pancakes"), eves.map { it.name })
        assertFalse(eves[1].canEdit)

        // Made private: gone for those who saved it, back when it's public again
        setSharing(alice, public.id, RecipeSharingRequest(null, isPublic = false))
        assertEquals(listOf("Bob's public"), jsonClient.get("/recipes") { bearerAuth(token(eve)) }.body<List<RecipeSummary>>().map { it.name })
        setSharing(alice, public.id, RecipeSharingRequest(null, isPublic = true))
        assertEquals(2, jsonClient.get("/recipes") { bearerAuth(token(eve)) }.body<List<RecipeSummary>>().size)

        val unsave = jsonClient.delete("/recipes/${public.id}/save?householdId=$home") { bearerAuth(token(eve)) }
        assertEquals(HttpStatusCode.NoContent, unsave.status)
        assertEquals(listOf("Bob's public"), jsonClient.get("/recipes") { bearerAuth(token(bob)) }.body<List<RecipeSummary>>().map { it.name })
        // A private recipe can't be saved
        assertEquals(HttpStatusCode.NotFound, save(bob, create(alice, recipe("Private")).body<Recipe>().id, home).status)
    }

    @Test
    fun `a deleted recipe stays 14 days for those who saved it, who can save a copy`() = testApplication {
        setupTestApplication()
        val home = household(bob)
        val public: Recipe = create(alice, recipe("Pancakes"), "public=true").body()
        save(bob, public.id, home)
        // Alice's own meal plan loses the meal at once; nobody else's does
        val alicesPlan = UUID.randomUUID()
        val bobsPlan = UUID.randomUUID()
        MealPlanRepository().create(alicesPlan, alice, null, LocalDate.of(2026, 10, 20), 7, 2)
        MealPlanRepository().create(bobsPlan, bob, home, LocalDate.of(2026, 10, 20), 7, 2)
        listOf(alicesPlan, bobsPlan).forEach {
            MealPlanRepository().setEntry(it, LocalDate.of(2026, 10, 20), "lunch", PlannedMeal(UUID.fromString(public.id), null, 2, false))
        }

        assertEquals(HttpStatusCode.NoContent, jsonClient.delete("/recipes/${public.id}") { bearerAuth(token(alice)) }.status)

        assertEquals(HttpStatusCode.NotFound, jsonClient.get("/recipes/${public.id}") { bearerAuth(token(alice)) }.status)
        assertTrue(jsonClient.get("/recipes") { bearerAuth(token(alice)) }.body<List<RecipeSummary>>().isEmpty())
        assertTrue(jsonClient.get("/recipes/discover") { bearerAuth(token(eve)) }.body<List<RecipeSummary>>().isEmpty())
        assertTrue(MealPlanRepository().get(alicesPlan, alice)!!.entries.isEmpty())
        assertEquals(1, MealPlanRepository().get(bobsPlan, bob)!!.entries.size)

        val kept: Recipe = jsonClient.get("/recipes/${public.id}") { bearerAuth(token(bob)) }.body()
        assertTrue(kept.availableUntil != null)
        assertFalse(kept.canEdit)
        // Others can no longer find or save it
        assertEquals(HttpStatusCode.NotFound, save(eve, public.id, null).status)

        val copy = jsonClient.post("/recipes/${public.id}/copy?householdId=$home") { bearerAuth(token(bob)) }
        assertEquals(HttpStatusCode.Created, copy.status)
        val copied: Recipe = copy.body()
        assertEquals(home.toString(), copied.householdId)
        assertFalse(copied.isPublic)
        assertTrue(copied.canEdit)
        assertEquals(public.ingredients, copied.ingredients)
        // The copy replaces the saved link
        assertEquals(listOf(copied.id), jsonClient.get("/recipes") { bearerAuth(token(bob)) }.body<List<RecipeSummary>>().map { it.id })

        assertEquals(0, RecipeRepository().purgeDeleted(Instant.now().plus(Duration.ofDays(13))))
        assertEquals(1, RecipeRepository().purgeDeleted(Instant.now().plus(Duration.ofDays(15))))
        assertNull(RecipeRepository().get(UUID.fromString(public.id)))
        assertTrue(MealPlanRepository().get(bobsPlan, bob)!!.entries.isEmpty())
    }

    @Test
    fun `a recipe nobody saved is deleted at once`() = testApplication {
        setupTestApplication()
        val public: Recipe = create(alice, recipe("Pancakes"), "public=true").body()

        jsonClient.delete("/recipes/${public.id}") { bearerAuth(token(alice)) }

        assertNull(RecipeRepository().get(UUID.fromString(public.id)))
    }

    private suspend fun ApplicationTestBuilder.setSharing(user: UUID, id: String, request: RecipeSharingRequest): HttpResponse =
        jsonClient.put("/recipes/$id/sharing") {
            contentType(ContentType.Application.Json)
            bearerAuth(token(user))
            setBody(request)
        }

    private suspend fun ApplicationTestBuilder.save(user: UUID, id: String, householdId: UUID?): HttpResponse =
        jsonClient.put("/recipes/$id/save?householdId=${householdId ?: ""}") { bearerAuth(token(user)) }

    @Test
    fun `import goes to the chosen household and skips names already there`() = testApplication {
        setupTestApplication()
        val home = household(alice, bob)
        val pancakes = """{"name": "Pancakes", "servings": 2, "ingredients": [{"amount": 2, "unit": null, "name": "egg"}]}"""
        jsonClient.post("/recipes/import?householdId=$home") {
            contentType(ContentType.Application.Json)
            bearerAuth(token(alice))
            setBody(pancakes)
        }

        val again: RecipeImportResponse = jsonClient.post("/recipes/import?householdId=$home") {
            contentType(ContentType.Application.Json)
            bearerAuth(token(bob))
            setBody(pancakes)
        }.body()

        assertEquals(listOf("Pancakes"), again.skipped)
        assertEquals(HttpStatusCode.Forbidden, jsonClient.post("/recipes/import?householdId=$home") {
            contentType(ContentType.Application.Json)
            bearerAuth(token(eve))
            setBody(pancakes)
        }.status)
    }

    @Test
    fun `import accepts a single recipe or an array and skips names already added`() = testApplication {
        setupTestApplication()
        val single = """{"formatVersion": 1, "name": "Pancakes", "servings": 2, "unknownField": true,
            "ingredients": [{"amount": 0.5, "unit": "l", "name": "milk"}, {"amount": 2, "unit": null, "name": "egg"}],
            "steps": ["Whisk.", "Fry."]}"""

        val first = import(alice, single)
        assertEquals(HttpStatusCode.OK, first.status)
        val firstResult: RecipeImportResponse = first.body()
        assertEquals(listOf("Pancakes"), firstResult.imported.map { it.name })

        val second: RecipeImportResponse = import(alice, """[$single, ${single.replace("Pancakes", "Waffles")}]""").body()
        assertEquals(listOf("Waffles"), second.imported.map { it.name })
        assertEquals(listOf("Pancakes"), second.skipped)

        // Another user's recipe with the same name isn't a duplicate of theirs
        val bobs: RecipeImportResponse = import(bob, single).body()
        assertEquals(listOf("Pancakes"), bobs.imported.map { it.name })

        val pancakes = transaction { RecipeTable.selectAll().count() }
        assertEquals(3L, pancakes)
    }

    @Test
    fun `import saves nothing when one recipe is invalid`() = testApplication {
        setupTestApplication()
        val good = """{"name": "Pancakes", "servings": 2, "ingredients": [{"amount": 2, "unit": null, "name": "egg"}]}"""
        val bad = """{"name": "Soup", "servings": 0, "ingredients": [{"amount": 1, "unit": "l", "name": "water"}]}"""

        val response = import(alice, "[$good, $bad]")

        assertEquals(HttpStatusCode.BadRequest, response.status)
        assertTrue(response.bodyAsText().contains("Recipe \\\"Soup\\\": servings must be between 1 and 100"), response.bodyAsText())
        assertEquals(0L, transaction { RecipeTable.selectAll().count() })
    }

    @Test
    fun `import reports which recipe doesn't match the format`() = testApplication {
        setupTestApplication()
        val good = """{"name": "Pancakes", "servings": 2, "ingredients": [{"amount": 2, "unit": null, "name": "egg"}]}"""
        val missingServings = """{"name": "Soup", "ingredients": []}"""

        val response = import(alice, "[$good, $missingServings]")

        assertEquals(HttpStatusCode.BadRequest, response.status)
        assertTrue(response.bodyAsText().contains("Recipe number 2 doesn't match the recipe format"), response.bodyAsText())
        assertEquals(HttpStatusCode.BadRequest, import(alice, "not json").status)
        assertEquals(HttpStatusCode.BadRequest, import(alice, "[]").status)
    }
}
