-- The offline validator has removed all raw nodes. A page break can produce
-- only these fixed writer constants. Never interpolate a document attribute.
local styles = {
  ['page-break-before:always'] = true, ['page-break-after:always'] = true,
  ['break-before:page'] = true, ['break-after:page'] = true,
}

function Div(div)
  if #div.content ~= 0 then return end
  local style = (div.attributes.style or ''):lower():gsub('%s+', ''):gsub(';$', '')
  if not (div.classes:includes('pagebreak') or div.classes:includes('page-break') or styles[style]) then
    return
  end
  if FORMAT == 'typst' then
    return pandoc.RawBlock('typst', '#pagebreak()')
  elseif FORMAT == 'docx' then
    return pandoc.RawBlock('openxml', '<w:p><w:r><w:br w:type="page"/></w:r></w:p>')
  end
end
