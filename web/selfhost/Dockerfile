FROM mcr.microsoft.com/dotnet/sdk:10.0 AS build
WORKDIR /src
COPY . ./
RUN dotnet publish SourCream.SelfHost.csproj -c Release -o /published

FROM mcr.microsoft.com/dotnet/aspnet:10.0
WORKDIR /app
COPY --from=build /published/ ./
ENV ASPNETCORE_URLS=http://+:8080 \
    SOURCREAM_WEB_ROOT=/site \
    SOURCREAM_GAME_PATH=/game/Data \
    SOURCREAM_STATE_PATH=/state
# First creation of the named volume copies this owned directory and marker.
# Only /state is writable; the server process remains non-root.
RUN mkdir -p /state && touch /state/.initialized \
    && chown -R "$APP_UID:$APP_UID" /state && chmod 0700 /state
EXPOSE 8080
USER $APP_UID
ENTRYPOINT ["dotnet", "SourCream.SelfHost.dll"]
