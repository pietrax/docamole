-- Pandoc's sandbox prevents the DOCX writer from loading files on its own.
-- Populate the media bag only from staged files and the configured cover logo.
local logo = os.getenv('MDPRESS_LOGO')
function Image(image)
  local src = image.src
  if src ~= logo and not src:match('^mdpress%-asset%-%d+%.png$') and not src:match('^mdpress%-asset%-%d+%.jpg$') then
    error('Unexpected image outside the offline render folder')
  end
  local file = assert(io.open(src, 'rb'))
  local data = assert(file:read('*a'))
  file:close()
  local mime = src:lower():match('%.jpe?g$') and 'image/jpeg' or 'image/png'
  pandoc.mediabag.insert(src, mime, data)
  return image
end
