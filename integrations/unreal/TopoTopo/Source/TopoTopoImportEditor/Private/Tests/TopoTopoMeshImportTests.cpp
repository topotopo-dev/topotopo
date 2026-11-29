// Copyright 2026 faxcorp, Apache-2.0
#if WITH_DEV_AUTOMATION_TESTS

#include "Engine/StaticMesh.h"
#include "Engine/Texture2D.h"
#include "HAL/FileManager.h"
#include "MaterialShared.h"
#include "Materials/MaterialInterface.h"
#include "Misc/AutomationTest.h"
#include "Misc/Base64.h"
#include "Misc/FileHelper.h"
#include "Misc/Paths.h"
#include "TopoTopoImporter.h"
#include "UObject/Package.h"
#include "UObject/UObjectIterator.h"

namespace
{
    bool WriteTriangleGlb(const FString& File, bool bNewPixels, bool bBlend)
    {
        // One UV-mapped triangle and one embedded 4x4 RGBA PNG. Only the pixels and alpha mode vary.
        const TCHAR* Image = bNewPixels
            ? TEXT("iVBORw0KGgoAAAANSUhEUgAAAAQAAAAECAYAAACp8Z5+AAAAEklEQVR4nGPQ2JLyHxkzkC4AALS4I/HcIdqDAAAAAElFTkSuQmCC")
            : TEXT("iVBORw0KGgoAAAANSUhEUgAAAAQAAAAECAYAAACp8Z5+AAAAEklEQVR4nGM4IWLzHxkzkC4AAGr4IXEw/7ePAAAAAElFTkSuQmCC");
        TArray<uint8> Png;
        if (!FBase64::Decode(Image, Png)) { return false; }
        const float Vertices[] = { 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1 };
        TArray<uint8> Bin;
        Bin.Append(reinterpret_cast<const uint8*>(Vertices), sizeof(Vertices));
        Bin.Append(Png);
        while (Bin.Num() % 4) { Bin.Add(0); }
        const FString Json = FString::Printf(TEXT(
            "{\"asset\":{\"version\":\"2.0\"},\"scene\":0,\"scenes\":[{\"nodes\":[0]}],"
            "\"nodes\":[{\"name\":\"Triangle\",\"mesh\":0}],\"meshes\":[{\"name\":\"Triangle\",\"primitives\":["
            "{\"attributes\":{\"POSITION\":0,\"TEXCOORD_0\":1},\"material\":0}]}],"
            "\"materials\":[{\"name\":\"Paint\",\"alphaMode\":\"%s\",\"pbrMetallicRoughness\":"
            "{\"baseColorFactor\":[1,1,1,%s],\"baseColorTexture\":{\"index\":0}}}],"
            "\"textures\":[{\"name\":\"PaintColor\",\"source\":0}],"
            "\"images\":[{\"name\":\"PaintColor\",\"bufferView\":2,\"mimeType\":\"image/png\"}],"
            "\"accessors\":[{\"bufferView\":0,\"componentType\":5126,\"count\":3,\"type\":\"VEC3\",\"min\":[0,0,0],\"max\":[1,1,0]},"
            "{\"bufferView\":1,\"componentType\":5126,\"count\":3,\"type\":\"VEC2\"}],"
            "\"bufferViews\":[{\"buffer\":0,\"byteOffset\":0,\"byteLength\":36,\"target\":34962},"
            "{\"buffer\":0,\"byteOffset\":36,\"byteLength\":24,\"target\":34962},"
            "{\"buffer\":0,\"byteOffset\":60,\"byteLength\":%d}],\"buffers\":[{\"byteLength\":%d}]}"),
            bBlend ? TEXT("BLEND") : TEXT("OPAQUE"), bBlend ? TEXT("0.38") : TEXT("1"), Png.Num(), Bin.Num());
        const FTCHARToUTF8 Encoded(*Json);
        TArray<uint8> Chunk;
        Chunk.Append(reinterpret_cast<const uint8*>(Encoded.Get()), Encoded.Length());
        while (Chunk.Num() % 4) { Chunk.Add(' '); }
        TArray<uint8> Glb;
        const auto Write32 = [&Glb](uint32 Value)
        {
            for (int32 Shift = 0; Shift < 32; Shift += 8) { Glb.Add(uint8(Value >> Shift)); }
        };
        Write32(0x46546c67);
        Write32(2);
        Write32(28 + Chunk.Num() + Bin.Num());
        Write32(Chunk.Num());
        Write32(0x4e4f534a);
        Glb.Append(Chunk);
        Write32(Bin.Num());
        Write32(0x004e4942);
        Glb.Append(Bin);
        return FFileHelper::SaveArrayToFile(Glb, *File);
    }

    UTexture2D* SlotTexture(const UStaticMesh* Mesh)
    {
        UMaterialInterface* Material = Mesh ? Mesh->GetMaterial(0) : nullptr;
        if (!Material) { return nullptr; }
        TArray<FMaterialParameterInfo> Params;
        TArray<FGuid> Ids;
        Material->GetAllTextureParameterInfo(Params, Ids);
        for (const FMaterialParameterInfo& Param : Params)
        {
            UTexture* Value = nullptr;
            if (Material->GetTextureParameterValue(Param, Value) && Value && Value->GetPathName().StartsWith(TEXT("/Temp/TopoTopo/")))
            {
                return Cast<UTexture2D>(Value);
            }
        }
        return nullptr;
    }

    struct FMeshFixture
    {
        FString Id = FGuid::NewGuid().ToString(EGuidFormats::Digits);
        FString Folder = TEXT("/Temp/TopoTopo/") + Id;
        FString Dir = FPaths::ConvertRelativePathToFull(FPaths::ProjectSavedDir()) / TEXT("TopoTopo/Tests") / Id;
        FString File = Dir / TEXT("Triangle.glb");
        TArray<FSoftObjectPath> Materials;
        FString Error;

        FMeshFixture() { IFileManager::Get().MakeDirectory(*Dir, true); }
        ~FMeshFixture()
        {
            IFileManager::Get().Delete(*File);
            IFileManager::Get().DeleteDirectory(*Dir);
            for (TObjectIterator<UPackage> It; It; ++It)
            {
                if (It->GetName().StartsWith(Folder + TEXT("/"))) { It->SetDirtyFlag(false); }
            }
        }

        UStaticMesh* Import() { return TopoTopo::ImportMeshForTest(File, Folder, TEXT("Triangle"), Materials, Error); }
    };
}

IMPLEMENT_SIMPLE_AUTOMATION_TEST(FTopoTopoTexturesFollowTest, "TopoTopo.Editor.Import.TexturesFollow",
    EAutomationTestFlags::EditorContext | EAutomationTestFlags::EngineFilter)

bool FTopoTopoTexturesFollowTest::RunTest(const FString&)
{
    FMeshFixture Fixture;
    if (!TestTrue(TEXT("Write the first GLB"), WriteTriangleGlb(Fixture.File, false, false))) { return false; }
    UStaticMesh* Mesh = Fixture.Import();
    if (!TestNotNull(FString::Printf(TEXT("Import the first mesh (%s)"), *Fixture.Error), Mesh)) { return false; }
    UTexture2D* Texture = SlotTexture(Mesh);
    if (!TestNotNull(TEXT("The mesh uses the embedded base colour texture"), Texture)) { return false; }
    TArray64<uint8> Before;
    if (!TestTrue(TEXT("Read the original source pixels"), Texture->Source.GetMipData(Before, 0))) { return false; }
    UPackage* CopyPackage = CreatePackage(*(Fixture.Folder / TEXT("Textures/ArtistCopy")));
    UTexture2D* Copy = DuplicateObject<UTexture2D>(Texture, CopyPackage, TEXT("ArtistCopy"));
    const FGuid CopyId = Copy->Source.GetId();

    if (!TestTrue(TEXT("Replace the GLB with different pixels"), WriteTriangleGlb(Fixture.File, true, false))) { return false; }
    UStaticMesh* Updated = Fixture.Import();
    if (!TestNotNull(FString::Printf(TEXT("Import the second mesh (%s)"), *Fixture.Error), Updated)) { return false; }
    TArray64<uint8> After;
    TestTrue(TEXT("Read the reimported source pixels"), Texture->Source.GetMipData(After, 0));
    TestTrue(TEXT("The original texture asset's source pixels changed"), Before != After);
    TestTrue(TEXT("The mesh still uses the original texture object"), SlotTexture(Updated) == Texture);
    TestEqual(TEXT("The artist's texture copy kept its source"), Copy->Source.GetId(), CopyId);
    int32 TextureCount = 0;
    for (TObjectIterator<UTexture2D> It; It; ++It)
    {
        if (*It != Copy && It->GetPathName().StartsWith(Fixture.Folder + TEXT("/"))) { ++TextureCount; }
    }
    TestEqual(TEXT("Only one imported texture exists"), TextureCount, 1);
    if (!HasAnyErrors()) { AddInfo(TEXT("Embedded texture pixels updated in place and the artist's copy stayed unchanged.")); }
    return true;
}

IMPLEMENT_SIMPLE_AUTOMATION_TEST(FTopoTopoBlendDisablesNaniteTest, "TopoTopo.Editor.Import.BlendDisablesNanite",
    EAutomationTestFlags::EditorContext | EAutomationTestFlags::EngineFilter)

bool FTopoTopoBlendDisablesNaniteTest::RunTest(const FString&)
{
    FMeshFixture Fixture;
    if (!TestTrue(TEXT("Write a GLB with a blended material"), WriteTriangleGlb(Fixture.File, false, true))) { return false; }
    UStaticMesh* Mesh = Fixture.Import();
    if (!TestNotNull(FString::Printf(TEXT("Import the blended mesh (%s)"), *Fixture.Error), Mesh)) { return false; }
    TestFalse(TEXT("A blended GLB imports with Nanite off"), Mesh->GetNaniteSettings().bEnabled);
    UMaterialInterface* Material = Mesh->GetMaterial(0);
    TestTrue(TEXT("The BLEND material has an effective translucent blend mode"), Material && IsTranslucentBlendMode(Material->GetBlendMode()));
    Mesh->GetNaniteSettings().bEnabled = true;
    if (!TestTrue(TEXT("Replace the blended GLB"), WriteTriangleGlb(Fixture.File, true, true))) { return false; }
    UStaticMesh* Updated = Fixture.Import();
    if (!TestNotNull(FString::Printf(TEXT("Reimport the blended mesh (%s)"), *Fixture.Error), Updated)) { return false; }
    TestTrue(TEXT("The mesh was updated in place"), Mesh == Updated);
    TestFalse(TEXT("A blended GLB reimports with Nanite off"), Updated->GetNaniteSettings().bEnabled);
    if (!HasAnyErrors()) { AddInfo(TEXT("Blended GLB meshes have Nanite off after import and reimport.")); }
    return true;
}

#endif
