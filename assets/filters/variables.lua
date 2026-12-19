-- Expand {{name}} in prose after parsing. Do not feed values back to the Markdown
-- reader, substitute in code or change link and image destinations.
local file = assert(io.open('variables.json', 'rb'))
local variables = pandoc.json.decode(file:read('*a'), false)
file:close()

local function expand(str)
  local text, count = str.text:gsub('{{([A-Za-z][A-Za-z0-9_%-]*)}}', function(key)
    return variables[key]
  end)
  if count == 0 then return end
  local inlines = pandoc.Inlines({})
  for line in (text .. '\n'):gmatch('([^\n]*)\n') do
    inlines:insert(pandoc.Str(line))
    inlines:insert(pandoc.LineBreak())
  end
  inlines:remove()
  return inlines
end

function Pandoc(doc)
  doc.meta.variables = nil
  doc.blocks = doc.blocks:walk({ Str = expand })
  return doc
end
