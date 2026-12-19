import { inflateRawSync } from 'node:zlib';
import {
  buildXlsx,
  columnName,
  crc32,
  excelDate,
  sheetNames,
  xmlText,
} from './xlsx';

/** Abre el zip a mano (lo justo para la prueba): nombre → contenido, revisando el CRC de cada archivo. */
function unzip(buf: Buffer): Map<string, string> {
  const end = buf.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  expect(end).toBeGreaterThan(0);
  const count = buf.readUInt16LE(end + 10);
  let p = buf.readUInt32LE(end + 16);
  const out = new Map<string, string>();
  for (let i = 0; i < count; i++) {
    expect(buf.readUInt32LE(p)).toBe(0x02014b50);
    const crc = buf.readUInt32LE(p + 16);
    const size = buf.readUInt32LE(p + 20);
    const nameLen = buf.readUInt16LE(p + 28);
    const local = buf.readUInt32LE(p + 42);
    const name = buf.subarray(p + 46, p + 46 + nameLen).toString('utf8');
    expect(buf.readUInt32LE(local)).toBe(0x04034b50);
    const start =
      local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
    const data = inflateRawSync(buf.subarray(start, start + size));
    expect(crc32(data)).toBe(crc);
    out.set(name, data.toString('utf8'));
    p += 46 + nameLen;
  }
  return out;
}

describe('Excel sin librerías', () => {
  it('ayudas: CRC32, columnas, fechas de Excel, nombres de hoja y texto escapado', () => {
    expect(crc32(Buffer.from('123456789'))).toBe(0xcbf43926);
    expect([0, 25, 26, 27, 701, 702].map(columnName)).toEqual([
      'A',
      'Z',
      'AA',
      'AB',
      'ZZ',
      'AAA',
    ]);
    expect(excelDate('2027-01-10')).toBe(46397);
    expect(excelDate('1900-03-01')).toBe(61);
    expect(excelDate('mañana')).toBeNull();
    expect(
      sheetNames([
        'Tabla: crédito/2027?',
        'Resumen',
        'resumen',
        'x'.repeat(40),
      ]),
    ).toEqual(['Tabla- crédito-2027-', 'Resumen', 'resumen 2', 'x'.repeat(31)]);
    expect(xmlText('a & b < c > "d"\u0001')).toBe(
      'a &amp; b &lt; c &gt; &quot;d&quot;',
    );
  });

  it('arma un libro válido: partes, hojas, formatos y textos que nunca son fórmulas', () => {
    const buf = buildXlsx(
      [
        {
          name: 'Tabla',
          title: 'Moto (prueba)',
          notes: ['Valores estimados por FerFinance.'],
          columns: [
            { header: 'Cuota', format: 'int' },
            { header: 'Fecha', format: 'date' },
            { header: 'Pago', format: 'money' },
            { header: 'Tasa', format: 'pct' },
            { header: 'Nota' },
          ],
          rows: [
            [1, '2027-01-10', '450000.00', 0.2925, '=HYPERLINK("http://x")'],
            [2, '2027-02-10', 450000.5, null, '  con espacios  '],
          ],
          totals: ['Total', null, '900000.50', null, null],
        },
        { name: 'Otra', columns: [{ header: 'A' }], rows: [] },
      ],
      { title: 'Prueba & cía', created: new Date('2027-01-10T15:00:00Z') },
    );
    expect(buf.subarray(0, 2).toString()).toBe('PK');
    const files = unzip(buf);
    expect([...files.keys()]).toEqual([
      '[Content_Types].xml',
      '_rels/.rels',
      'docProps/core.xml',
      'docProps/app.xml',
      'xl/workbook.xml',
      'xl/_rels/workbook.xml.rels',
      'xl/styles.xml',
      'xl/worksheets/sheet1.xml',
      'xl/worksheets/sheet2.xml',
    ]);
    expect(files.get('xl/workbook.xml')).toContain(
      '<sheet name="Tabla" sheetId="1" r:id="rId1"/>',
    );
    expect(files.get('xl/_rels/workbook.xml.rels')).toContain(
      'Target="styles.xml"',
    );
    expect(files.get('docProps/core.xml')).toContain(
      '<dc:title>Prueba &amp; cía</dc:title>',
    );
    const sheet = files.get('xl/worksheets/sheet1.xml') as string;
    // Título, nota, encabezado en la fila 4 (fijo) y datos.
    expect(sheet).toContain('<pane ySplit="4" topLeftCell="A5"');
    expect(sheet).toContain('<c r="B5" s="3"><v>46397</v></c>');
    expect(sheet).toContain('<c r="C5" s="2"><v>450000</v></c>');
    expect(sheet).toContain('<c r="D5" s="4"><v>0.2925</v></c>');
    expect(sheet).toContain('<c r="C6" s="2"><v>450000.5</v></c>');
    // Lo que parece fórmula queda como texto.
    expect(sheet).toContain('<is><t>=HYPERLINK(&quot;http://x&quot;)</t></is>');
    expect(sheet).not.toContain('<f>');
    expect(sheet).toContain('<t xml:space="preserve">  con espacios  </t>');
    // Totales en negrilla con su formato de plata.
    expect(sheet).toContain('<c r="C7" s="7"><v>900000.5</v></c>');
    // Cada XML empieza bien y cierra.
    for (const [name, xml] of files) {
      expect(xml.startsWith('<?xml')).toBe(true);
      expect(xml.trim().endsWith('>')).toBe(true);
      expect(name).not.toContain('\\');
    }
  });
});
