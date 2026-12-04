FROM node:22-alpine AS builder
WORKDIR /app
COPY backend/package*.json ./backend/
COPY web/package*.json ./web/
RUN npm --prefix backend ci && npm --prefix web ci
COPY backend ./backend
COPY web ./web
COPY db ./db
COPY docs/openapi.yaml ./docs/openapi.yaml
RUN npm --prefix backend run build && npm --prefix web run build

FROM node:22-alpine
WORKDIR /app
ENV NODE_ENV=production
COPY --from=builder /app/web ./web
COPY --from=builder /app/backend/dist ./backend/dist
COPY --from=builder /app/backend/node_modules ./backend/node_modules
COPY --from=builder /app/db ./db
COPY --from=builder /app/docs/openapi.yaml ./docs/openapi.yaml
EXPOSE 3000
CMD ["npm", "--prefix", "web", "run", "start"]
