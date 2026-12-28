#!/usr/bin/env bash
# Compile the same pure C# ballot policy that the authenticated session uses.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
qa="$(mktemp -d)"
trap 'rm -rf -- "$qa"' EXIT
cp "$here/CoopSurrenderBallot.cs" "$qa/"
cat > "$qa/test.csproj" <<'CS'
<Project Sdk="Microsoft.NET.Sdk">
  <PropertyGroup><TargetFramework>net10.0</TargetFramework><OutputType>Exe</OutputType><ImplicitUsings>enable</ImplicitUsings></PropertyGroup>
</Project>
CS
cat > "$qa/NuGet.Config" <<'XML'
<configuration><packageSources><clear /></packageSources></configuration>
XML
cat > "$qa/Program.cs" <<'CS'
using static CoopSurrenderBallot;
static void Check(bool success,string label) { if(!success)throw new Exception(label);Console.WriteLine("PASS "+label); }
Check(Decision(1,0,0)==null&&CanVote(1,0,0,1,false)&&!CanVote(1,0,0,2,false),"sole owner only");
Check(Decision(1,1,0)==1&&Decision(1,0,1)==0,"sole owner both choices");
Check(Decision(3,0,0)==null&&Decision(3,1,0)==null&&Decision(3,2,0)==null,"no unilateral acceptance");
Check(Decision(3,3,0)==1,"unanimity accepts");
Check(Decision(3,1,2)==0&&Decision(3,2,1)==0&&Decision(3,0,1)==0&&Decision(3,0,2)==0,"any refusal resolves without waiting");
Check(!CanVote(3,1,0,1,false)&&CanVote(3,1,0,2,false)&&!CanVote(3,0,1,2,false),"no duplicate or post-refusal vote");
Check(!CanVote(3,0,0,4,false)&&!CanVote(3,0,0,0,false)&&!CanVote(3,0,0,3,false)&&!CanVote(3,0,0,1,true),"outsider or invalid bit or already dispatched");
try { Decision(3,4,0); throw new Exception("outsider mask accepted"); } catch(ArgumentException) { Console.WriteLine("PASS invalid ballot rejected"); }
CS
dotnet build "$qa/test.csproj" --configfile "$qa/NuGet.Config" --nologo -v quiet
"${DOTNET_RUNTIME:-dotnet}" "$qa/bin/Debug/net10.0/test.dll"
