# The landing page as a container (Lightsail container service; scripts/deploy.sh landing).
# Build from the repository root, because the page reuses the web app's office scene and tokens:
#   docker build -f landing/Dockerfile .
# Next builds where the build runs (fast, native); the result is plain JavaScript for any platform.

FROM --platform=$BUILDPLATFORM node:22-bookworm-slim AS build
WORKDIR /src
COPY web/src ./web/src
COPY landing/package.json landing/package-lock.json ./landing/
RUN cd landing && npm ci --no-audit --no-fund
COPY landing ./landing
ENV NEXT_TELEMETRY_DISABLED=1 NEXT_OUTPUT=standalone
RUN cd landing && npm run build

FROM node:22-bookworm-slim
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 PORT=3000 HOSTNAME=0.0.0.0
WORKDIR /app
# standalone keeps the folder layout under the build root (/src): the server is landing/server.js.
COPY --from=build /src/landing/.next/standalone ./
COPY --from=build /src/landing/.next/static ./landing/.next/static
COPY --from=build /src/landing/public ./landing/public
USER node
EXPOSE 3000
CMD ["node", "landing/server.js"]
