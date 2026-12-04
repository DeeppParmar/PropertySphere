FROM node:22-alpine AS builder
WORKDIR /app
COPY backend/package*.json ./backend/
RUN npm --prefix backend ci
COPY backend ./backend
COPY db ./db
COPY docs/openapi.yaml ./docs/openapi.yaml
RUN npm --prefix backend run build

FROM node:22-alpine
WORKDIR /app
ENV NODE_ENV=production
COPY --from=builder /app/backend/package*.json ./backend/
COPY --from=builder /app/backend/node_modules ./backend/node_modules
COPY --from=builder /app/backend/dist ./backend/dist
COPY --from=builder /app/db ./db
COPY --from=builder /app/docs/openapi.yaml ./docs/openapi.yaml
EXPOSE 4000
CMD ["node", "backend/dist/server.js"]
