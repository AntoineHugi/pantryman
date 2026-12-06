# eclipse-temurin images are multi-arch (amd64 + arm64), so this also builds on Apple Silicon
FROM eclipse-temurin:17-jdk AS build
WORKDIR /app
COPY . .
# Use the wrapper so the Gradle version matches local builds and CI
RUN ./gradlew clean installDist --no-daemon

# Java 27 offers post-quantum key exchange (X25519MLKEM768) by default, so the connections to
# Neon and Resend use it. The build stays on 17.
FROM eclipse-temurin:27-jre
# Netty loads its native library: allow it, without the warning at start
ENV JAVA_OPTS="--enable-native-access=ALL-UNNAMED"
WORKDIR /app
COPY --from=build /app/build/install/pantryman /app
EXPOSE 8000

CMD ["./bin/pantryman", "-port=8000"]
