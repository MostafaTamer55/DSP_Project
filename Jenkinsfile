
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
                sh '''
                    set -e

                    docker pull "$IMAGE_NAME:$BUILD_NUMBER"

                    if docker container inspect "$CONTAINER_NAME" >/dev/null 2>&1; then
                        docker stop "$CONTAINER_NAME"
                        docker rm "$CONTAINER_NAME"
                    fi

                    docker run -d \
                        --name "$CONTAINER_NAME" \
                        -p 5173:80 \
                        --restart unless-stopped \
                        "$IMAGE_NAME:$BUILD_NUMBER"
                '''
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

