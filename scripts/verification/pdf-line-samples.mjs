// Lines in which English and Arabic or Hebrew stand side by side, and rows of numbers. Each is the words as they stand on the
// page, from left to right, and the line as people read it. writtenPdf() turns the letters of
// Arabic and Hebrew words round. Chromium and LibreOffice draw the lines in this way.
import { writtenPdf } from './pdf-script-samples.mjs';

const lines = [
  // Lines from the left
  [['Our friends', 'أحمد', 'محمد,', 'came to dinner yesterday evening.'], 'Our friends محمد, أحمد came to dinner yesterday evening.'],
  [['Visit', 'עולם', 'שלום,', 'now'], 'Visit שלום, עולם now'],
  [['The street signs show', 'חיפה', 'ירושלים,', 'in white letters on a green background.'], 'The street signs show ירושלים, חיפה in white letters on a green background.'],
  [['Our guests were', 'משה', 'דוד,', 'and', 'שרה', 'too.'], 'Our guests were דוד, משה and שרה too.'],
  [['محمد', 'wrote this long letter to his good friend', 'أحمد'], 'محمد wrote this long letter to his good friend أحمد'],
  [['1.', 'שלום'], '1. שלום'],
  [['•', 'עולם', 'שלום'], '• שלום עולם'],
  [['Translate:', 'وداعا', 'شكرا;', 'مرحبا;'], 'Translate: مرحبا; شكرا; وداعا'],
  [['The names are', 'לאה', 'רחל,', 'שרה,', 'משה,', 'דוד,'], 'The names are דוד, משה, שרה, רחל, לאה'],
  // Lines from the right
  [['متاح', '789 456 0123', 'الهاتف'], 'الهاتف 0123 456 789 متاح'],
  [['פתוח', '4567 123 03', 'הטלפון'], 'הטלפון 03 123 4567 פתוח'],
  [['اليوم', '123456 30 49+', 'على'], 'على +49 30 123456 اليوم'],
  [['متاح', '0147-555', 'الهاتف'], 'الهاتف 555-0147 متاح'],
  [['%15', 'النسبة'], 'النسبة 15%'],
  [['על כל', '15%', 'הנחה'], 'הנחה 15% על כל'],
  [['17-05-2024', 'التاريخ'], 'التاريخ 2024-05-17'],
  // A number that was set from the left all the same
  [['פתוח', '03 123 4567', 'הטלפון'], 'הטלפון 03 123 4567 פתוח'],
  [['+49 30 123456', 'هاتف'], 'هاتف +49 30 123456'],
  [['שלומך', 'מה', ',David Smith', 'שלום,'], 'שלום, David Smith, מה שלומך'],
  [['עכשיו', 'iPhone 15 Pro Max', 'קנה'], 'קנה iPhone 15 Pro Max עכשיו'],
  [['.Berlin, Germany', 'ב', 'גרים', 'הם'], 'הם גרים ב Berlin, Germany.'],
];
export const mixedLines = lines.map(([, text]) => text);
export const mixedText = () => writtenPdf([lines.map(([words]) => ({ words, left: 40 }))]);
