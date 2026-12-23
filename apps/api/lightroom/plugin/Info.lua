return {
	LrSdkVersion = 6.0,
	LrSdkMinimumVersion = 5.0,
	LrToolkitIdentifier = "qralbum.lightroom", -- never changes: Lightroom ties collections and notes to it
	LrPluginName = "{{brand}}",
	LrExportServiceProvider = { title = "{{brand}}", file = "Publish.lua" },
	LrMetadataProvider = "Metadata.lua",
	LrLibraryMenuItems = { { title = "{{menu}}", file = "Selection.lua" } },
	VERSION = { major = 1, minor = 0, revision = 0 },
}
