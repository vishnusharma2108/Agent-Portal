const XLSX = require('xlsx');
const path = require('path');
const fs = require('fs');

const columns = [
  'Agent Code', 'Load ID', 'Load Number', 'Login Status', 'Load Type',
  'Book Load Status', 'Error Message', 'Processing Status',
];

function writeReport(filePath, results) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const rows = results.map((result) => Object.fromEntries(columns.map((column) => [column, result[column] ?? ''])));
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, XLSX.utils.json_to_sheet(rows, { header: columns }), 'Results');
  XLSX.writeFile(workbook, filePath);
}

module.exports = { writeReport, columns };
