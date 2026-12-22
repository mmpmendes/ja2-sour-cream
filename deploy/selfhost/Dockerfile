FROM mcr.microsoft.com/dotnet/sdk:10.0 AS build
WORKDIR /src
COPY web/selfhost/ web/selfhost/
RUN dotnet publish web/selfhost/*.csproj -c Release -o /published -p:AssemblyName=SourCream.SelfHost

FROM mcr.microsoft.com/dotnet/aspnet:10.0
WORKDIR /app
COPY --from=build /published/ ./
ENV ASPNETCORE_URLS=http://+:8080 \
    SOURCREAM_WEB_ROOT=/site \
    SOURCREAM_GAME_PATH=/game/Data
EXPOSE 8080
USER $APP_UID
ENTRYPOINT ["dotnet", "SourCream.SelfHost.dll"]
