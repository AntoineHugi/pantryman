package org.pantry

import io.ktor.serialization.kotlinx.json.json
import io.ktor.server.application.*
import io.ktor.server.netty.*
import io.ktor.server.plugins.contentnegotiation.ContentNegotiation
import kotlinx.serialization.json.Json
import org.pantry.postgres.DatabaseFactory
import org.pantry.plugins.*
import org.pantry.di.appModule
import org.koin.ktor.plugin.Koin
import org.koin.logger.slf4jLogger
import org.koin.ktor.ext.inject
import org.pantry.services.RecipeService
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlin.time.Duration.Companion.hours


fun main(args: Array<String>): Unit = EngineMain.main(args)

fun Application.module() {
    configureCors()

    install(ContentNegotiation) {
        json(Json {
            prettyPrint = true
            isLenient = true
            // Tolerate fields from older/newer clients (e.g. an outdated installed app)
            ignoreUnknownKeys = true
        })
    }
    install(Koin) {
        slf4jLogger()
        modules(appModule(this@module))
    }

    val config = environment.config
    val dbConfig = config.config("db")
    val url = System.getenv("DB_URL") ?: dbConfig.property("url").getString()
    val user = System.getenv("DB_USER") ?: dbConfig.property("user").getString()
    val password = System.getenv("DB_PASSWORD") ?: dbConfig.property("password").getString()

    DatabaseFactory.init(url, user, password)

    configureStatusPages()
    configureSecurity()
    configureRateLimiting()
    authAPI()
    groceriesApi()
    householdsApi()
    recipesApi()
    mealPlansApi()
    pantryApi()
    stockApi()
    purgeDeletedRecipes()
}

// Deleted recipes that others saved are kept 14 days (RecipeRepository.KEEP_DELETED). The free
// Render instance sleeps when idle, so this runs at every start as well as every few hours.
private fun Application.purgeDeletedRecipes() {
    val recipeService by inject<RecipeService>()
    launch {
        while (isActive) {
            try {
                val purged = recipeService.purgeDeleted()
                if (purged > 0) log.info("Purged $purged deleted recipes")
            } catch (e: Exception) {
                log.warn("Purging deleted recipes failed", e)
            }
            delay(6.hours)
        }
    }
}
