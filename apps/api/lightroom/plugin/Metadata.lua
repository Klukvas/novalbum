local S = require "Strings"
return {
	metadataFieldsForPhotos = { { id = "note", title = S.note, dataType = "string", searchable = true, browsable = true } },
	schemaVersion = 1,
}
