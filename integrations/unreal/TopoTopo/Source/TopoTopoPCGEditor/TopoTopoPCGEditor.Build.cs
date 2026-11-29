// Copyright 2026 faxcorp, Apache-2.0
using UnrealBuildTool;

public class TopoTopoPCGEditor : ModuleRules
{
    public TopoTopoPCGEditor(ReadOnlyTargetRules Target) : base(Target)
    {
        PCHUsage = PCHUsageMode.UseExplicitOrSharedPCHs;
        PrivateDependencyModuleNames.AddRange(new[]
        {
            "Core", "CoreUObject", "Engine", "TopoTopoPCG", "TopoTopoImport", "TopoTopoImportEditor", "PCG", "Projects", "UnrealEd", "ToolMenus",
            "Slate", "SlateCore", "Json", "ImageCore", "AssetRegistry", "InterchangeCore",
            "InterchangeEngine", "InterchangePipelines", "Landscape", "LandscapeEditor"
        });
    }
}
