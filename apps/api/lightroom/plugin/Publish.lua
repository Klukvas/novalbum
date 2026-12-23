local LrBinding = import "LrBinding"
local LrDialogs = import "LrDialogs"
local LrErrors = import "LrErrors"
local LrFileUtils = import "LrFileUtils"
local LrFunctionContext = import "LrFunctionContext"
local LrHttp = import "LrHttp"
local LrPathUtils = import "LrPathUtils"
local LrTasks = import "LrTasks"
local LrView = import "LrView"

local Api = require "Api"
local Config = require "Config"
local S = require "Strings"

local P = {
	supportsIncrementalPublish = "only",
	small_icon = "icon.png",
	titleForPublishedCollection = S.collection,
	titleForGoToPublishedCollection = S.goTo,
	hideSections = { "exportLocation", "video" },
	allowFileFormats = { "JPEG" },
	allowColorSpaces = { "sRGB" },
	canExportVideo = false,
	exportPresetFields = {},
}

-- Connection -----------------------------------------------------------------

local function show(props, home, code)
	props.qaStatus = home and string.format(S.connected, home.studio) or code == "no_key" and S.disconnected or Api.message(code)
	props.LR_cantExportBecause = not home and S.disconnected or nil
end
local function connect(props)
	LrFunctionContext.postAsyncTaskWithContext("qralbum.connect", function(context)
		LrDialogs.attachErrorDialogToFunctionContext(context)
		local form = LrBinding.makePropertyTable(context)
		form.key, form.error = "", ""
		while true do
			local f = LrView.osFactory()
			local answer = LrDialogs.presentModalDialog {
				title = string.format(S.connectTitle, Config.brand), actionVerb = S.save, cancelVerb = S.cancel,
				contents = f:column {
					bind_to_object = form, spacing = f:control_spacing(),
					f:static_text { title = S.connectText, width_in_chars = 48, height_in_lines = 2 },
					f:push_button { title = S.openSite, action = function() LrHttp.openUrlInBrowser(Config.site .. "/" .. Config.locale .. "/studio/settings#lightroom") end },
					f:row { f:static_text { title = S.key }, f:edit_field { value = LrView.bind "key", width_in_chars = 40, immediate = true } },
					f:static_text { title = LrView.bind "error", width_in_chars = 48, height_in_lines = 2 },
				},
			}
			if answer ~= "ok" then return end
			local key = form.key:gsub("%s", "")
			local home, code
			if key ~= "" then home, code = Api.home(key) else code = "key_unknown" end
			if home then Api.remember(key); show(props, home); return end
			form.error = Api.message(code)
		end
	end)
end
function P.startDialog(props)
	props.qaStatus = S.checking
	props.LR_cantExportBecause = S.checking
	LrTasks.startAsyncTask(function() show(props, Api.home()) end)
end
function P.sectionsForTopOfDialog(f, props)
	return { {
		title = S.account,
		f:row {
			bind_to_object = props, spacing = f:control_spacing(),
			f:static_text { title = LrView.bind "qaStatus", fill_horizontal = 1 },
			f:push_button { title = S.connect, action = function() connect(props) end },
		},
	} }
end

-- One collection fills one album ----------------------------------------------

function P.getCollectionBehaviorInfo() return { defaultCollectionName = S.first, defaultCollectionCanBeDeleted = true, canAddCollection = true, maxCollectionSetDepth = 0 } end
function P.viewForCollectionSettings(f, _, info)
	local settings, state = info.collectionSettings, info.pluginContext
	settings.albumId = settings.albumId or ""
	settings.LR_canSaveCollection = settings.albumId ~= ""
	settings:addObserver("albumId", function(_, _, id) settings.LR_canSaveCollection = id ~= nil and id ~= "" end)
	state.albums = { { title = S.loading, value = settings.albumId } }
	state.hint = S.albumHint
	LrTasks.startAsyncTask(function()
		local home, code = Api.home()
		local items, known = { { title = S.pick, value = "" } }, settings.albumId == ""
		for _, a in ipairs(home and home.albums or {}) do
			items[#items + 1] = { title = a.title .. ", " .. a.date, value = a.id }
			known = known or a.id == settings.albumId
		end
		if home and not known then settings.albumId = "" end -- the album was deleted on the site
		if home then state.albums = items end
		if not home then state.hint = Api.message(code) elseif #items == 1 then state.hint = S.noAlbums end
	end)
	return f:group_box {
		title = Config.brand, fill_horizontal = 1, spacing = f:control_spacing(),
		f:row {
			f:static_text { title = S.album },
			f:popup_menu { items = LrView.bind { key = "albums", bind_to_object = state }, value = LrView.bind { key = "albumId", bind_to_object = settings }, width_in_chars = 36 },
		},
		f:static_text { title = LrView.bind { key = "hint", bind_to_object = state }, width_in_chars = 52, height_in_lines = 2 },
	}
end
local function albumOf(collection)
	local id = collection and (collection:getCollectionInfoSummary().collectionSettings or {}).albumId
	return id ~= "" and id or nil
end
-- Removing a collection is tidying up in Lightroom. The couple's album is deleted only on the site, where the consequences are spelled out.
function P.shouldDeletePublishedCollection(_, info)
	local name = info.name or ""
	if name == "" and info.collections and info.collections[1] then name = info.collections[1]:getName() end
	return LrDialogs.confirm(string.format(S.dropTitle, name), S.dropText, S.drop, S.cancel) == "ok" and "ignore" or "cancel"
end
function P.goToPublishedCollection(_, info)
	LrTasks.startAsyncTask(function()
		local id = albumOf(info.publishedCollection)
		LrHttp.openUrlInBrowser(Config.site .. "/" .. Config.locale .. "/studio" .. (id and "/albums/" .. id or ""))
	end)
end
-- Only new pixels are worth a new upload: stars, labels and our own notes are not shown to guests.
function P.metadataThatTriggersRepublish() return { default = false, customMetadata = false } end

-- Publishing -------------------------------------------------------------------

-- These stop everything: the next photo would meet the same wall.
local fatal = { offline = true, no_key = true, key_unknown = true, album_gone = true, read_only = true, quota_exceeded = true, pass_full = true }

function P.processRenderedPhotos(_, export)
	local album = albumOf(export.publishedCollection)
	if not album then LrErrors.throwUserError(S.chooseAlbum) end
	local total = export.exportSession:countRenditions()
	export:configureProgress { title = string.format(S.publishing, Config.brand, total) }
	for _, rendition in export:renditions { stopIfCanceled = true } do
		local ok, path = rendition:waitForRender()
		if ok then
			local photo, code = Api.upload(album, path, LrPathUtils.leafName(path), rendition.publishedPhotoId)
			LrFileUtils.delete(path)
			if photo then
				rendition:recordPublishedPhotoId(photo.id)
				rendition:recordPublishedPhotoUrl(photo.url)
			elseif fatal[code] then LrErrors.throwUserError(Api.message(code))
			else rendition:uploadFailed(Api.message(code)) end
		else rendition:uploadFailed(path) end
	end
end
function P.deletePhotosFromPublishedCollection(_, ids, deleted, collectionId)
	local LrApplication = import "LrApplication"
	local album = albumOf(LrApplication.activeCatalog():getPublishedCollectionByLocalIdentifier(collectionId))
	for from = 1, #ids, 200 do
		local part = {}
		for i = from, math.min(from + 199, #ids) do part[#part + 1] = ids[i] end
		if album then
			local ok, code = Api.remove(album, part)
			-- An album deleted on the site has no photos left, so Lightroom may forget them too.
			if not ok and code ~= "album_gone" then LrErrors.throwUserError(Api.message(code)) end
		end
		for _, id in ipairs(part) do deleted(id) end
	end
end
return P
