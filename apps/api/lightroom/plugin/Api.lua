local LrHttp = import "LrHttp"
local LrPasswords = import "LrPasswords"
local LrTasks = import "LrTasks"

local Config = require "Config"
local Json = require "Json"
local S = require "Strings"

local Api = {}
local KEY = "key"

function Api.key() local k = LrPasswords.retrieve(KEY); return k ~= "" and k or nil end
function Api.remember(key) LrPasswords.store(KEY, key) end
function Api.message(code) return S.err[code] or string.format(S.err.other, tostring(code)) end

local function headers(key, kind)
	local h = { { field = "Authorization", value = "Bearer " .. key } }
	-- "skip" keeps Lightroom from adding text/plain.
	if kind then h[#h + 1] = { field = "Content-Type", value = kind } end
	return h
end
local function encode(s) return (s:gsub("[^%w%-%._~]", function(c) return string.format("%%%02X", c:byte()) end)) end
-- Data, or nil and an error code.
local function answer(body, info)
	local status = body and info and info.status
	if not status then return nil, "offline" end
	local data = Json.decode(body)
	if status >= 200 and status < 300 and type(data) == "table" then return data end
	if type(data) == "table" and data.error then return nil, status == 413 and "photo_too_large" or data.error end
	return nil, status == 413 and "photo_too_large" or status
end
local function call(key, send)
	key = key or Api.key()
	if not key then return nil, "no_key" end
	return answer(send(Config.site .. "/api/lightroom", key))
end

function Api.home(key) return call(key, function(url, k) return LrHttp.get(url, headers(k, "skip"), 20) end) end
function Api.selection(album) return call(nil, function(url, k) return LrHttp.get(url .. "/albums/" .. album .. "/selection", headers(k, "skip"), 30) end) end
function Api.remove(album, ids)
	return call(nil, function(url, k) return LrHttp.post(url .. "/albums/" .. album .. "/photos/delete", Json.strings("ids", ids), headers(k, "application/json"), "POST", 60) end)
end
-- The site needs a moment to finish the previous version, and networks at venues blink: both are worth another try.
-- Repeating is safe, the same file is recognised by its content.
function Api.upload(album, path, name, replace)
	local data, code
	for try = 1, 4 do
		data, code = call(nil, function(url, k)
			url = url .. "/albums/" .. album .. "/photos?name=" .. encode(name) .. (replace and "&replace=" .. encode(tostring(replace)) or "")
			return LrHttp.postMultipart(url, { { name = "file", fileName = "photo.jpg", filePath = path, contentType = "image/jpeg" } }, headers(k), 300)
		end)
		local again = code == "offline" or code == "photo_busy" or (type(code) == "number" and code >= 500)
		if data or not again or try == 4 then return data, code end
		LrTasks.sleep(2 * try)
	end
end
return Api
