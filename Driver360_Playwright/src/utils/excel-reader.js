const XLSX = require('xlsx');

function readLoads(filePath) {
  const workbook = XLSX.readFile(filePath, { cellText: false, cellDates: false });
  const sheet = workbook.Sheets[workbook.SheetNames[0]];
  if (!sheet) throw new Error(`No worksheet found in ${filePath}`);
  const rows = XLSX.utils.sheet_to_json(sheet, { header: 1, defval: '' });
  const headers = (rows.shift() || []).map((value) => String(value).trim());
  const loadColumn = headers.indexOf('LoadID');
  if (loadColumn < 0) throw new Error('Input workbook must have a column named LoadID.');

  const seen = new Set();
  return rows.map((cells, index) => {
    const rowNumber = index + 2;
    const loadId = String(cells[loadColumn] ?? '').trim();
    const result = { rowNumber, loadId, agentCode: '', loadNumber: '', inputStatus: 'VALID', inputError: '' };
    if (!loadId) {
      result.inputStatus = 'INVALID';
      result.inputError = 'LoadID is blank.';
    } else if (!/^[A-Za-z]{3}[0-9]+$/.test(loadId)) {
      result.inputStatus = 'INVALID';
      result.inputError = 'Expected three letters followed by one or more digits.';
    } else if (seen.has(loadId.toUpperCase())) {
      result.inputStatus = 'INVALID';
      result.inputError = 'Duplicate LoadID in this input workbook.';
    } else {
      result.agentCode = loadId.slice(0, 3).toUpperCase();
      result.loadNumber = loadId.slice(3);
      seen.add(loadId.toUpperCase());
    }
    return result;
  });
}

module.exports = { readLoads };
