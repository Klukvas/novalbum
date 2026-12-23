-- A stand-in for Lightroom: just enough of its SDK to run the real plug-in against the real API.
-- It is strict where Lightroom is: network and catalog reads only inside a task, writes only inside a gate,
-- a new collection cannot be used before its gate returns, no yielding across a plain pcall.
-- Usage: lua5.1 host.lua <plug-in folder> <state file> <script>
local folder, stateFile, script = arg[1], arg[2], arg[3]
package.path = folder .. "/?.lua"
local rawRequire = require
local state = { store = {}, photos = {}, collections = {}, published = {}, messages = {}, opened = {}, active = {} }
do local f = io.open(stateFile); if f then f:close(); state = dofile(stateFile) end end

local gate, tasks = false, {}
local function inTask(what) assert(coroutine.running(), what .. " outside a task"); coroutine.yield() end
local function inGate(what) assert(gate, what .. " outside a write gate") end
local function spawn(f, ...) local a = { ... }; tasks[#tasks + 1] = coroutine.create(function() f(unpack(a)) end) end
function runTasks()
	while #tasks > 0 do
		local t = table.remove(tasks, 1)
		local ok, e = coroutine.resume(t)
		if not ok then state.messages[#state.messages + 1] = "ERROR " .. tostring(type(e) == "table" and e.user or e) elseif coroutine.status(t) ~= "dead" then tasks[#tasks + 1] = t end
	end
end

local function quote(s) return "'" .. s:gsub("'", "'\\''") .. "'" end
local function curl(url, headers, extra)
	inTask("network")
	local h = ""
	for _, x in ipairs(headers or {}) do if x.value ~= "skip" then h = h .. " -H " .. quote(x.field .. ": " .. x.value) end end
	local p = io.popen("curl -s -w '\\n%{http_code}' " .. h .. " " .. extra .. " " .. quote(url)); local out = p:read("*a"); p:close()
	local body, status = out:match("^(.*)\n(%d+)$")
	if status == "000" then return nil, { error = { errorCode = "cannotConnectToHost" } } end
	return body, { status = tonumber(status) }
end
local function observable(t)
	local data, watch = t or {}, {}
	return setmetatable({}, { __index = function(_, k) if k == "addObserver" then return function(self, key, f) watch[key] = watch[key] or {}; table.insert(watch[key], function(v) f(self, key, v) end) end end; return data[k] end,
		__newindex = function(_, k, v) local same = data[k] == v; data[k] = v; if not same then for _, f in ipairs(watch[k] or {}) do f(v) end end end })
end
observableTable = observable
local view = setmetatable({}, { __index = function(_, kind) return function(_, args) if kind:find("spacing") then return 8 end; return { kind = kind, args = args } end end })

local function photo(p)
	return setmetatable({ data = p, localIdentifier = p.name }, { __index = {
		getFormattedMetadata = function(_, k) inTask("metadata"); assert(k == "fileName"); return p.name end,
		getRawMetadata = function(_, k) inTask("metadata"); if k == "isVirtualCopy" then return false end; assert(k == "dateTimeOriginalISO8601"); return p.taken end,
		getPropertyForPlugin = function(_, plug, k) assert(plug == _PLUGIN and k == "note"); return p.note end,
		setPropertyForPlugin = function(_, plug, k, v) inGate("setPropertyForPlugin"); assert(plug == _PLUGIN and k == "note" and type(v) == "string"); p.note = v end,
	} })
end
local function find(name) for _, p in ipairs(state.photos) do if p.name == name then return p end end end
local fresh = {}
local function collection(c)
	return setmetatable({ data = c, localIdentifier = c.id }, { __index = {
		type = function() return "LrCollection" end, getName = function() inTask("getName"); return c.name end,
		removeAllPhotos = function() inGate("removeAllPhotos"); assert(not fresh[c.name], "collection used inside the gate that made it"); c.photos = {} end,
		addPhotos = function(_, list) inGate("addPhotos"); for _, p in ipairs(list) do table.insert(c.photos, p.data.name) end end,
	} })
end
function publishedCollection(c)
	return setmetatable({ data = c, localIdentifier = c.id }, { __index = {
		type = function() return "LrPublishedCollection" end, getName = function() inTask("getName"); return c.name end,
		getCollectionInfoSummary = function() inTask("summary"); return { name = c.name, collectionSettings = c.settings } end,
		getPublishedPhotos = function() inTask("getPublishedPhotos"); local out = {}; for name, id in pairs(c.remote) do out[#out + 1] = { getRemoteId = function() return id end, getPhoto = function() return photo(find(name)) end } end; return out end,
	} })
end
local catalog = {
	withWriteAccessDo = function(_, name, f, t) inTask("write"); assert(type(name) == "string" and t.timeout and not gate); gate = true; f(); gate = false; fresh = {}; return "executed" end,
	createCollection = function(_, name, _, prior) inGate("createCollection"); for _, c in ipairs(state.collections) do if c.name == name then return prior and collection(c) or nil end end; local c = { id = 900 + #state.collections, name = name, photos = {} }; table.insert(state.collections, c); fresh[name] = true; return collection(c) end,
	getPublishServices = function(_, id) inTask("services"); assert(id == _PLUGIN.id); return { { getChildCollections = function() local out = {}; for i, c in ipairs(state.published) do out[i] = publishedCollection(c) end; return out end } } end,
	getPublishedCollectionByLocalIdentifier = function(_, id) for _, c in ipairs(state.published) do if c.id == id then return publishedCollection(c) end end end,
	getActiveSources = function() local out = { "kAllPhotos" }; for _, c in ipairs(state.published) do if state.active[c.id] then out = { publishedCollection(c) } end end; return out end,
	setActiveSources = function(_, s) state.shown = s[1].data.name; return true end,
	findPhotos = function(_, q) inTask("findPhotos"); local d, out = q.searchDesc, {}; assert(d.criteria == "filename" and d.operation == "any"); for _, p in ipairs(state.photos) do if p.name:lower():find(d.value:lower(), 1, true) then out[#out + 1] = photo(p) end end; return out end,
}
local sdk = {
	LrApplication = { activeCatalog = function() return catalog end },
	LrBinding = { makePropertyTable = function(c) assert(c); return observable() end },
	LrDialogs = {
		attachErrorDialogToFunctionContext = function(c) assert(c) end, message = function(a, b) table.insert(state.messages, a .. "\n" .. (b or "")) end,
		confirm = function(a) table.insert(state.messages, a); return "ok" end,
		presentModalDialog = function(d) inTask("dialog"); local form = d.contents.args.bind_to_object; local typed = table.remove(state.typed or {}, 1); state.lastError = form.error; if not typed then return "cancel" end; form.key = typed; return "ok" end,
	},
	LrErrors = { throwUserError = function(m) error({ user = m }, 0) end },
	LrFileUtils = { delete = function(p) return os.remove(p) end },
	LrFunctionContext = { postAsyncTaskWithContext = function(n, f) assert(type(n) == "string"); spawn(f, { name = n }) end },
	LrHttp = {
		get = function(url, h) return curl(url, h, "") end,
		post = function(url, body, h, m) return curl(url, h, "-X " .. m .. " --data-binary " .. quote(body)) end,
		postMultipart = function(url, parts, h) local p = parts[1]; return curl(url, h, "-F " .. quote(p.name .. "=@" .. p.filePath .. ";type=" .. p.contentType .. ";filename=" .. p.fileName)) end,
		openUrlInBrowser = function(u) table.insert(state.opened, u) end,
	},
	LrPasswords = { store = function(k, v) state.store[k] = v end, retrieve = function(k) return state.store[k] end },
	LrPathUtils = { leafName = function(p) return p:match("[^/]+$") end, removeExtension = function(p) return (p:gsub("%.[^.]+$", "")) end },
	LrProgressScope = function(a) assert(a.functionContext); return { setCancelable = function() end, isCanceled = function() return false end, setPortionComplete = function() end, done = function() end } end,
	LrTasks = { startAsyncTask = spawn, sleep = function(s) inTask("sleep"); os.execute("sleep " .. s) end },
	LrView = { osFactory = function() return view end, bind = function(b) assert(type(b) == "string" or b.key); return b end },
}
function import(name) return assert(sdk[name], "no such namespace: " .. name) end
_PLUGIN = { id = "qralbum.lightroom" }
require = function(name) return rawRequire(name) end
factory = view

-- Publishes the named files into a published collection the way Lightroom does: every photo is rendered to a temporary file first.
function publish(P, c, files)
	local list = {}
	for _, f in ipairs(files) do
		list[#list + 1] = { publishedPhotoId = c.remote[f.name],
			waitForRender = function() inTask("render"); local tmp = os.tmpname(); os.remove(tmp); os.execute("mkdir " .. tmp); tmp = tmp .. "/" .. f.name:gsub("%.[^.]+$", ".jpg"); os.execute("cp " .. quote(f.file) .. " " .. quote(tmp)); f.tmp = tmp; return true, tmp end,
			recordPublishedPhotoId = function(_, id) c.remote[f.name] = id end, recordPublishedPhotoUrl = function(_, u) f.url = u end,
			uploadFailed = function(_, m) table.insert(state.messages, "FAILED " .. f.name .. ": " .. m) end }
	end
	spawn(function() P.processRenderedPhotos({}, { publishedCollection = publishedCollection(c), exportSession = { countRenditions = function() return #list end }, configureProgress = function(_, a) state.progress = a.title end, renditions = function(_, a) assert(a.stopIfCanceled and state.progress); return ipairs(list) end }) end)
	runTasks()
	for _, f in ipairs(files) do if f.tmp and io.open(f.tmp) then error("temporary file left behind: " .. f.tmp) end end
end

S0 = state
setmetatable(_G, { __newindex = function(_, k) error("the plug-in made a global: " .. tostring(k), 2) end })

dofile(script)
runTasks()
local function dump(v) if type(v) == "table" then local o = {}; for k, x in pairs(v) do o[#o + 1] = "[" .. dump(k) .. "]=" .. dump(x) end; return "{" .. table.concat(o, ",") .. "}" end; return type(v) == "string" and string.format("%q", v) or tostring(v) end
local f = io.open(stateFile, "w"); f:write("return " .. dump(state)); f:close()
-- What the test reads.
local function json(v)
	if type(v) == "table" then
		if #v > 0 or next(v) == nil then local o = {}; for i, x in ipairs(v) do o[i] = json(x) end; return "[" .. table.concat(o, ",") .. "]" end
		local o = {}; for k, x in pairs(v) do o[#o + 1] = json(tostring(k)) .. ":" .. json(x) end; return "{" .. table.concat(o, ",") .. "}"
	end
	return type(v) == "string" and '"' .. v:gsub('[\\"]', "\\%0"):gsub("\n", "\\n") .. '"' or tostring(v)
end
print(json(state))
