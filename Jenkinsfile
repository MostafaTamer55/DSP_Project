
pipeline {
    agent any

    options {
        timestamps()
        disableConcurrentBuilds()
    }

    environment {
        IMAGE_NAME = 'moatazdiaaata/dsp-frontend'
        CONTAINER_NAME = 'dsp-frontend'
    }

    stages {

        stage('Checkout') {
            steps {
                git branch: 'main',
                    url: 'https://github.com/MostafaTamer55/DSP_Project.git'
            }
        }

        stage('CI - Lint & Build') {
            steps {
                sh '''
                    set -e

                    docker run --rm \
                        --user "$(id -u):$(id -g)" \
                        -e HOME=/tmp \
                        -e npm_config_cache=/tmp/npm-cache \
                        -v jenkins_home:/var/jenkins_home \
                        -w "$WORKSPACE" \
                        node:22-bookworm-slim \
                        sh -c 'npm ci --no-audit --no-fund && npm run lint && npm run build'
                '''
            }
        }

        stage('Docker Build') {
            steps {
                withCredentials([
                    string(credentialsId: 'supabase-url',
                           variable: 'SUPABASE_URL'),
                    string(credentialsId: 'supabase-anon-key',
                           variable: 'SUPABASE_ANON_KEY')
                ]) {
                    sh '''
                        set -e

                        docker build \
                            --build-arg VITE_SUPABASE_URL="$SUPABASE_URL" \
                            --build-arg VITE_SUPABASE_ANON_KEY="$SUPABASE_ANON_KEY" \
                            -t "$IMAGE_NAME:$BUILD_NUMBER" \
                            -t "$IMAGE_NAME:latest" .
                    '''
                }
            }
        }

        stage('Docker Push') {
            steps {
                withCredentials([
                    usernamePassword(
                        credentialsId: 'dockerhub-credentials',
                        usernameVariable: 'DOCKERHUB_USER',
                        passwordVariable: 'DOCKERHUB_TOKEN'
                    )
                ]) {
                    sh '''
                        set -e

                        echo "$DOCKERHUB_TOKEN" | docker login \
                            --username "$DOCKERHUB_USER" \
                            --password-stdin

                        docker push "$IMAGE_NAME:$BUILD_NUMBER"
                        docker push "$IMAGE_NAME:latest"

                        docker logout
                    '''
                }
            }
        }

        stage('Deploy') {
            steps {
                script {
                    // Gemini API keys: one Jenkins "Secret text" credential per key (KEY1..KEY5).
                    // Missing IDs are skipped, so keys can be added or removed without editing this file.
                    // The keys are joined into GEMINI_API_KEYS and passed to the container at run time
                    // (never baked into the image); nginx rotates between them in the /api/gemini/ proxy.
                    // withCredentials masks every key in the build log.
                    def geminiKeyIds = ['KEY1', 'KEY2', 'KEY3', 'KEY4', 'KEY5']
                    def geminiBindings = []
                    for (int i = 0; i < geminiKeyIds.size(); i++) {
                        def credId = geminiKeyIds[i]
                        try {
                            withCredentials([string(credentialsId: credId, variable: 'GEMINI_KEY_PROBE')]) {
                                // only checks that the credential exists
                            }
                            geminiBindings << string(credentialsId: credId, variable: "GEMINI_KEY_${i + 1}")
                        } catch (err) {
                            echo "Gemini credential '${credId}' not found, skipping it."
                        }
                    }
                    echo "Gemini proxy: ${geminiBindings.size()} key credential(s) found."

                withCredentials(geminiBindings) {
                sh '''
                    set -e

                    # Join the available keys (empty entries are ignored by 40-gemini-proxy.sh).
                    export GEMINI_API_KEYS="${GEMINI_KEY_1:-},${GEMINI_KEY_2:-},${GEMINI_KEY_3:-},${GEMINI_KEY_4:-},${GEMINI_KEY_5:-}"

                    NEW_CONTAINER="dsp-frontend-new"
                    BACKUP_IMAGE="dsp-frontend-backup:latest"

                    # Pull the new image
                    docker pull "$IMAGE_NAME:$BUILD_NUMBER"

                    # Save current image for rollback
                    OLD_IMAGE=$(docker inspect "$CONTAINER_NAME" --format '{{.Config.Image}}')

                    docker tag "$OLD_IMAGE" "$BACKUP_IMAGE"

                    # Remove any previous temporary container
                    docker rm -f "$NEW_CONTAINER" 2>/dev/null || true

                    # Start new version on temporary port
                    docker run -d \
                        --name "$NEW_CONTAINER" \
                        -p 5174:80 \
                        --restart unless-stopped \
                        -e GEMINI_API_KEYS \
                        "$IMAGE_NAME:$BUILD_NUMBER"

                    # Health Check
                    HEALTHY=0

                    for i in $(seq 1 15); do
                        if docker exec "$NEW_CONTAINER" wget -qO- http://localhost/health >/dev/null 2>&1; then
                            HEALTHY=1
                            break
                        fi
                        sleep 2
                    done

                    if [ "$HEALTHY" -ne 1 ]; then
                        echo "New container health check failed!"
                        docker logs "$NEW_CONTAINER"
                        docker rm -f "$NEW_CONTAINER"
                        exit 1
                    fi

                    # Replace old container after successful health check
                    docker stop "$CONTAINER_NAME"
                    docker rm "$CONTAINER_NAME"

                    if ! docker run -d \
                        --name "$CONTAINER_NAME" \
                        -p 5173:80 \
                        --restart unless-stopped \
                        -e GEMINI_API_KEYS \
                        "$IMAGE_NAME:$BUILD_NUMBER"; then

                        echo "Deployment failed. Rolling back..."

                        docker rm -f "$CONTAINER_NAME" 2>/dev/null || true

                        docker run -d \
                            --name "$CONTAINER_NAME" \
                            -p 5173:80 \
                            --restart unless-stopped \
                        -e GEMINI_API_KEYS \
                            "$BACKUP_IMAGE"

                        docker rm -f "$NEW_CONTAINER"
                        exit 1
                    fi

                    # Final health check
                    sleep 3

                    if ! docker exec "$CONTAINER_NAME" wget -qO- http://localhost/health >/dev/null 2>&1; then
                        echo "Final health check failed. Rolling back..."

                        docker rm -f "$CONTAINER_NAME"

                        docker run -d \
                            --name "$CONTAINER_NAME" \
                            -p 5173:80 \
                            --restart unless-stopped \
                        -e GEMINI_API_KEYS \
                            "$BACKUP_IMAGE"

                        docker rm -f "$NEW_CONTAINER"
                        exit 1
                    fi

                    # Cleanup temporary container
                    docker rm -f "$NEW_CONTAINER"

                    echo "Deployment completed successfully!"
                '''
                }
                }
            }
        }
    }

    post {
        success {
            echo 'DSP Pipeline completed successfully!'
        }

        failure {
            echo 'DSP Pipeline failed. Check the stage logs.'
        }

        always {
            sh 'docker logout || true'
        }
    }
}
