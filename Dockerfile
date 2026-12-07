FROM node:24-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build

FROM node:24-alpine
WORKDIR /app
ENV PORT=8080 HOST=0.0.0.0
COPY --from=build /app/dist ./dist
COPY server.mjs .
USER node
EXPOSE 8080
ENTRYPOINT ["node", "server.mjs"]
