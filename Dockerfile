FROM node:24-alpine AS build
ARG LOCALKIT_PROFILE=full
ENV LOCALKIT_PROFILE=$LOCALKIT_PROFILE
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build

FROM node:24-alpine
WORKDIR /app
ENV PORT=8318 HOST=0.0.0.0
COPY --from=build /app/dist ./dist
COPY server.mjs .
USER node
EXPOSE 8318
HEALTHCHECK --interval=30s --timeout=3s --start-period=40s --retries=3 CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||8318)+'/healthz').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
ENTRYPOINT ["node", "server.mjs"]
