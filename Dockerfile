# 1. Build the Angular frontend (Angular 14 needs Node 16)
FROM node:16-bullseye-slim AS ui
WORKDIR /ui
COPY angular-chat-ng14/chat-ng14/package.json angular-chat-ng14/chat-ng14/package-lock.json ./
RUN npm ci
COPY angular-chat-ng14/chat-ng14/angular.json angular-chat-ng14/chat-ng14/tsconfig*.json ./
COPY angular-chat-ng14/chat-ng14/src ./src
RUN NG_CLI_ANALYTICS=false npm run build

# 2. Build the Spring Boot jar with the frontend inside it
FROM maven:3.9-eclipse-temurin-17 AS app
WORKDIR /app
COPY chat-websocket/pom.xml .
COPY chat-websocket/src ./src
COPY --from=ui /ui/dist/angular-chat/ ./src/main/resources/static/
# Download libraries from Google's copy of Maven Central (Central can answer 429 on shared build servers)
RUN echo '<settings><mirrors><mirror><id>google</id><mirrorOf>central</mirrorOf><url>https://maven-central.storage-download.googleapis.com/maven2/</url></mirror></mirrors></settings>' > /tmp/settings.xml
RUN mvn -B -q -s /tmp/settings.xml package -DskipTests

# 3. Run the jar
FROM eclipse-temurin:17-jre
WORKDIR /app
COPY --from=app /app/target/websocket-0.0.1-SNAPSHOT.jar app.jar
# Settings for a small server (512 MB memory)
ENV JAVA_TOOL_OPTIONS="-XX:MaxRAMPercentage=60 -XX:TieredStopAtLevel=1"
# Render tells the app which port to use through PORT
CMD ["sh", "-c", "exec java -Dserver.port=${PORT:-10000} -jar app.jar"]
