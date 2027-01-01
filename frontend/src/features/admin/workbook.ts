// Produce one blank admission row with the chosen program ID and year already filled in.
import { strToU8, zipSync } from 'fflate'
export function template(programId: string, year: number) {
  const sheet = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main'
  const rel = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
  const pkg = 'http://schemas.openxmlformats.org/package/2006/relationships'
  const header = ['email', 'nameEn', 'nameAr', 'programId', 'admissionYear']
  const string = (ref: string, text: string) =>
    '<c r="' + ref + '" t="inlineStr"><is><t>' + text + '</t></is></c>'
  if (!/^[a-f0-9-]{36}$/i.test(programId) || !Number.isInteger(year)) throw new Error('Invalid template')
  const row = header.map((v, i) => string('ABCDE'[i] + '1', v)).join('')
  const bytes = zipSync({
    '[Content_Types].xml': strToU8(
      '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>',
    ),
    '_rels/.rels': strToU8(
      '<Relationships xmlns="' +
        pkg +
        '"><Relationship Id="rId1" Type="' +
        rel +
        '/officeDocument" Target="xl/workbook.xml"/></Relationships>',
    ),
    'xl/workbook.xml': strToU8(
      '<workbook xmlns="' +
        sheet +
        '" xmlns:r="' +
        rel +
        '"><sheets><sheet name="Admissions" sheetId="1" r:id="rId1"/></sheets></workbook>',
    ),
    'xl/_rels/workbook.xml.rels': strToU8(
      '<Relationships xmlns="' +
        pkg +
        '"><Relationship Id="rId1" Type="' +
        rel +
        '/worksheet" Target="worksheets/sheet1.xml"/></Relationships>',
    ),
    'xl/worksheets/sheet1.xml': strToU8(
      '<worksheet xmlns="' +
        sheet +
        '"><cols><col min="1" max="3" width="32" customWidth="1"/><col min="4" max="4" width="44" customWidth="1"/><col min="5" max="5" width="19" customWidth="1"/></cols><sheetData><row r="1">' +
        row +
        '</row><row r="2">' +
        string('D2', programId) +
        '<c r="E2"><v>' +
        year +
        '</v></c></row></sheetData></worksheet>',
    ),
  })
  return new Blob([new Uint8Array(bytes)], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  })
}
