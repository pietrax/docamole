-- mdpress: prepares images for Typst, and for DOCX on Windows.
-- Pandoc runs in the private render folder. MDPRESS_BASE is the source folder.
-- Problems are reported on stderr as mdpress:image-not-found:<src> and mdpress:image-unreachable:<src>.
local base = pandoc.system.environment().MDPRESS_BASE
local stage = os.getenv('MDPRESS_STAGE') == '1'
local staged = {}
local count = 0

local function exists(path)
  if pandoc.path.exists then return pandoc.path.exists(path) end
  local f = io.open(path, 'rb')
  if f then
    f:close()
    return true
  end
  return false
end

local function stage_image(path)
  if staged[path] then return staged[path] end
  count = count + 1
  local ext = path:match('%.(%w+)$') or 'png'
  local name = 'media-' .. count .. '.' .. ext:lower()
  -- The native copy API handles Unicode filenames. Keep older Pandoc support.
  if pandoc.system.copy then
    pandoc.system.copy(path, name)
  else
    local source = assert(io.open(path, 'rb'))
    local out = assert(io.open(name, 'wb'))
    for chunk in source:lines(65536) do assert(out:write(chunk)) end
    source:close()
    assert(out:close())
  end
  staged[path] = name
  return name
end

function Image(img)
  local src = img.src
  -- Mermaid diagrams have already been rendered under the working directory.
  if src:match('^mermaid%-%w+/diagram%-%d+%.png$') and exists(src) then
    return img
  end
  if src:match('^data:') then
    return nil
  end

  if src:match('^https?://') then
    if FORMAT == 'docx' then return nil end
    local ok, mime, contents = pcall(pandoc.mediabag.fetch, src)
    if not ok or not contents then
      io.stderr:write('mdpress:image-unreachable:' .. src .. '\n')
      return img.caption
    end
    count = count + 1
    local ext = (mime and mime:match('image/(%a+)')) or 'png'
    if ext == 'jpeg' then
      ext = 'jpg'
    end
    local path = 'remote-' .. count .. '.' .. ext
    local f = assert(io.open(path, 'wb'))
    f:write(contents)
    f:close()
    img.src = path
    return img
  end

  -- pandoc passes local sources percent-encoded: try the literal path, then the decoded one.
  local decoded = src:gsub('%%(%x%x)', function(h)
    return string.char(tonumber(h, 16))
  end)
  local function resolve(candidate)
    if base and not pandoc.path.is_absolute(candidate) then
      return pandoc.path.normalize(pandoc.path.join({ base, candidate }))
    end
    return candidate
  end
  local path = resolve(src)
  if not exists(path) then
    path = resolve(decoded)
  end
  if not exists(path) then
    io.stderr:write('mdpress:image-not-found:' .. src .. '\n')
    return img.caption
  end
  img.src = stage and stage_image(path) or path
  return img
end
