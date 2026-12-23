-- Lightroom has no JSON of its own. Decodes any document, encodes only what the plug-in sends: a list of strings under one key.
local Json = {}

local function utf8(n)
	if n < 0x80 then return string.char(n) end
	if n < 0x800 then return string.char(0xC0 + math.floor(n / 0x40), 0x80 + n % 0x40) end
	if n < 0x10000 then return string.char(0xE0 + math.floor(n / 0x1000), 0x80 + math.floor(n / 0x40) % 0x40, 0x80 + n % 0x40) end
	return string.char(0xF0 + math.floor(n / 0x40000), 0x80 + math.floor(n / 0x1000) % 0x40, 0x80 + math.floor(n / 0x40) % 0x40, 0x80 + n % 0x40)
end
local plain = { b = "\b", f = "\f", n = "\n", r = "\r", t = "\t" }

-- Returns nil for anything that is not JSON, an HTML error page of a proxy for example.
function Json.decode(s)
	if type(s) ~= "string" then return nil end
	local value
	local function skip(i) return s:find("[^ \t\r\n]", i) or #s + 1 end
	local function text(i)
		local out = {}
		while true do
			local j = s:find('["\\]', i)
			if not j then return nil end
			out[#out + 1] = s:sub(i, j - 1)
			if s:sub(j, j) == '"' then return table.concat(out), j + 1 end
			local c = s:sub(j + 1, j + 1)
			if c == "u" then
				local n = tonumber(s:sub(j + 2, j + 5), 16)
				if not n then return nil end
				i = j + 6
				if n >= 0xD800 and n < 0xDC00 and s:sub(i, i + 1) == "\\u" then
					local low = tonumber(s:sub(i + 2, i + 5), 16)
					if low then n = 0x10000 + (n - 0xD800) * 0x400 + (low - 0xDC00); i = i + 6 end
				end
				out[#out + 1] = utf8(n)
			else out[#out + 1] = plain[c] or c; i = j + 2 end
		end
	end
	local function list(i, close, item)
		i = skip(i)
		if s:sub(i, i) == close then return i + 1 end
		while true do
			i = item(i)
			if not i then return nil end
			i = skip(i)
			local c = s:sub(i, i)
			if c == close then return i + 1 end
			if c ~= "," then return nil end
			i = skip(i + 1)
		end
	end
	-- Gives back the value and where it ends. No end means a mistake. null becomes nil.
	function value(i)
		i = skip(i)
		local c = s:sub(i, i)
		if c == '"' then return text(i + 1) end
		if c == "[" then
			local out, n = {}, 0
			local e = list(i + 1, "]", function(j) local v, k = value(j); n = n + 1; out[n] = v; return k end)
			return out, e
		end
		if c == "{" then
			local out = {}
			local e = list(i + 1, "}", function(j)
				if s:sub(j, j) ~= '"' then return nil end
				local key, k = text(j + 1)
				if not key then return nil end
				k = skip(k)
				if s:sub(k, k) ~= ":" then return nil end
				local v, last = value(k + 1)
				out[key] = v
				return last
			end)
			return out, e
		end
		if s:sub(i, i + 3) == "true" then return true, i + 4 end
		if s:sub(i, i + 4) == "false" then return false, i + 5 end
		if s:sub(i, i + 3) == "null" then return nil, i + 4 end
		local number = s:match("^-?%d+%.?%d*[eE]?[+-]?%d*", i)
		if number then return tonumber(number), i + #number end
		return nil, nil
	end
	local v, e = value(1)
	if not e or skip(e) <= #s then return nil end
	return v
end
function Json.strings(key, items)
	local out = {}
	for i, v in ipairs(items) do out[i] = '"' .. tostring(v):gsub('[\\"%c]', "") .. '"' end
	return '{"' .. key .. '":[' .. table.concat(out, ",") .. "]}"
end
return Json
