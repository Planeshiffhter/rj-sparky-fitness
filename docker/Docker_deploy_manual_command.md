docker buildx build --platform linux/amd64,linux/arm64 -t planeshiffhter/rj-sparky-fitness:v0.15.0 -f docker/Dockerfile.frontend . --push
docker buildx build --platform linux/amd64,linux/arm64 -t planeshiffhter/rj-sparky-fitness_server:v0.15.0 -f docker/Dockerfile.backend SparkyFitnessServer --push

docker-compose -f docker-compose.db_dev.yml up -d
