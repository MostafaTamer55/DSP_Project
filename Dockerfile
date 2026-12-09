# syntax=docker/dockerfile:1

# --- Stage 1: Build React + Vite frontend ---
FROM node:22-bookworm-slim AS builder

WORKDIR /app

COPY package.json package-lock.json ./

ENV NODE_OPTIONS="--dns-result-order=ipv4first"
RUN npm config set fetch-retries 5 \
 && npm config set fetch-retry-mintimeout 20000 \
 && npm config set fetch-retry-maxtimeout 120000 \
 && npm config set maxsockets 2 \
 && npm ci --no-audit --no-fund

COPY . .

ARG VITE_SUPABASE_URL=""
ARG VITE_SUPABASE_ANON_KEY=""
ARG VITE_API_BASE_URL=""
ARG VITE_GEMINI_PROXY_URL=""
ARG VITE_GEMINI_MODEL=""
ARG VITE_ENABLE_ASSESSMENT_ENGINE="true"

ENV VITE_SUPABASE_URL=${VITE_SUPABASE_URL}
ENV VITE_SUPABASE_ANON_KEY=${VITE_SUPABASE_ANON_KEY}
ENV VITE_API_BASE_URL=${VITE_API_BASE_URL}
ENV VITE_GEMINI_PROXY_URL=${VITE_GEMINI_PROXY_URL}
ENV VITE_GEMINI_MODEL=${VITE_GEMINI_MODEL}
ENV VITE_ENABLE_ASSESSMENT_ENGINE=${VITE_ENABLE_ASSESSMENT_ENGINE}

RUN npm run build

# --- Stage 2: Serve static bundle with Nginx ---
FROM nginx:1.27-alpine AS production

COPY nginx.conf /etc/nginx/conf.d/default.conf

# AI tutor Gemini proxy: API keys are NOT baked into the JavaScript bundle or the image. At start-up
# 40-gemini-proxy.sh reads GEMINI_API_KEYS (comma-separated, passed with `docker run -e`) and
# generates the nginx proxy config that rotates between the keys.
COPY docker/40-gemini-proxy.sh /docker-entrypoint.d/40-gemini-proxy.sh
COPY docker/gemini-proxy-disabled.conf /etc/nginx/snippets/gemini-proxy.conf
RUN sed -i 's/\r$//' /docker-entrypoint.d/40-gemini-proxy.sh \
 && chmod +x /docker-entrypoint.d/40-gemini-proxy.sh
COPY --from=builder /app/dist /usr/share/nginx/html

EXPOSE 80

CMD ["nginx", "-g", "daemon off;"]
