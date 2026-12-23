-- Library > Plug-in Extras: gathers what the couple picked into an ordinary collection and brings their notes.
local LrApplication = import "LrApplication"
local LrDialogs = import "LrDialogs"
local LrErrors = import "LrErrors"
local LrFunctionContext = import "LrFunctionContext"
local LrPathUtils = import "LrPathUtils"
local LrProgressScope = import "LrProgressScope"

local Api = require "Api"
local Config = require "Config"
local S = require "Strings"

local function write(catalog, name, change)
	if catalog:withWriteAccessDo(name, change, { timeout = 20 }) == "aborted" then LrErrors.throwUserError(S.busy) end
end
local function albumOf(collection) local id = (collection:getCollectionInfoSummary().collectionSettings or {}).albumId; return id ~= "" and id or nil end

-- The collections that are open now, or else all of them. Several collections may fill one album.
local function targets(catalog)
	local function group(list)
		local by, order = {}, {}
		for _, c in ipairs(list) do
			local id = albumOf(c)
			if id then
				if not by[id] then by[id] = {}; order[#order + 1] = id end
				table.insert(by[id], c)
			end
		end
		return by, order
	end
	local all, mine = {}, {}
	for _, service in ipairs(catalog:getPublishServices(_PLUGIN.id)) do for _, c in ipairs(service:getChildCollections()) do all[#all + 1] = c; mine[c.localIdentifier] = true end end
	local open = {}
	for _, s in ipairs(catalog:getActiveSources()) do if type(s) ~= "string" and s:type() == "LrPublishedCollection" and mine[s.localIdentifier] then open[albumOf(s) or ""] = true end end
	local by, order = group(all)
	local chosen = {}
	for _, id in ipairs(order) do if open[id] then chosen[#chosen + 1] = id end end
	return by, #chosen > 0 and chosen or order
end
-- Photos that reached the album past Lightroom: the same file name and, when both know it, the same second.
-- Photos already linked to the album are someone else: cameras repeat their numbers.
local function byName(catalog, item, linked)
	local base, found = LrPathUtils.removeExtension(item.name):lower(), {}
	for _, p in ipairs(catalog:findPhotos { searchDesc = { criteria = "filename", operation = "any", value = LrPathUtils.removeExtension(item.name) } }) do
		if LrPathUtils.removeExtension(p:getFormattedMetadata("fileName")):lower() == base and not linked[p.localIdentifier] and not p:getRawMetadata("isVirtualCopy") then
			local taken = p:getRawMetadata("dateTimeOriginalISO8601")
			if item.takenAt == "" or not taken or taken:sub(1, 19) == item.takenAt then found[#found + 1] = p end
		end
	end
	return #found == 1 and found[1] or nil -- two candidates are a guess, and a wrong photo is worse than a missing one
end

LrFunctionContext.postAsyncTaskWithContext("qralbum.selection", function(context)
	LrDialogs.attachErrorDialogToFunctionContext(context)
	local catalog = LrApplication.activeCatalog()
	local by, albums = targets(catalog)
	if #albums == 0 then LrDialogs.message(S.selAction, string.format(S.selNoService, Config.brand), "info"); return end
	local progress = LrProgressScope { title = S.selLoading, functionContext = context }
	progress:setCancelable(true)

	local lines, missing, made, notes, choosing = {}, {}, {}, false, false
	for n, id in ipairs(albums) do
		if progress:isCanceled() then return end
		progress:setPortionComplete(n - 1, #albums)
		local sel, code = Api.selection(id)
		if not sel and code ~= "album_gone" then LrErrors.throwUserError(Api.message(code)) end
		if sel and #sel.items > 0 then
			local known, linked, photos, wishes, picked = {}, {}, {}, {}, {}
			for _, c in ipairs(by[id]) do for _, p in ipairs(c:getPublishedPhotos()) do local photo = p:getPhoto(); known[tostring(p:getRemoteId())] = photo; linked[photo.localIdentifier] = true end end
			for _, item in ipairs(sel.items) do
				local photo = known[item.id] or byName(catalog, item, linked)
				picked[item.id] = true
				if photo then photos[#photos + 1] = photo; wishes[#photos] = item.note else missing[#missing + 1] = item.name end
			end
			local name, target = string.format(S.selTitle, sel.title), nil
			-- A new collection can be filled only after the step that made it is over.
			write(catalog, S.selAction, function() target = catalog:createCollection(name, nil, true) end)
			write(catalog, S.selAction, function()
				target:removeAllPhotos()
				if #photos > 0 then target:addPhotos(photos) end
				-- A note that was taken back disappears here too.
				for remote, p in pairs(known) do if not picked[remote] and (p:getPropertyForPlugin(_PLUGIN, "note") or "") ~= "" then p:setPropertyForPlugin(_PLUGIN, "note", "") end end
				for i, p in ipairs(photos) do
					local note = wishes[i]
					notes = notes or note ~= ""
					if note ~= (p:getPropertyForPlugin(_PLUGIN, "note") or "") then p:setPropertyForPlugin(_PLUGIN, "note", note) end
				end
			end)
			made[#made + 1] = target
			lines[#lines + 1] = string.format(S.selCount, sel.title, #photos, #sel.items)
			choosing = choosing or not sel.sent
		end
	end
	progress:done()
	if #made == 0 then LrDialogs.message(S.selNone, S.selNoneText, "info"); return end
	catalog:setActiveSources { made[1] }
	if choosing then lines[#lines + 1] = S.selOpen end
	if notes then lines[#lines + 1] = string.format(S.selNotes, Config.brand) end
	if #missing > 0 then
		local short = {}
		for i = 1, math.min(#missing, 12) do short[i] = missing[i] end
		lines[#lines + 1] = string.format(S.selMissing, table.concat(short, ", ") .. (#missing > 12 and "…" or ""))
	end
	LrDialogs.message(S.selDone, table.concat(lines, "\n"), "info")
end)
