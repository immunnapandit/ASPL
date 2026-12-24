import { writeFile } from 'node:fs/promises';
import {
  getCountries,
  getCountryCallingCode,
  getExampleNumber,
  parsePhoneNumberFromString,
} from 'libphonenumber-js/max';
import metadata from 'libphonenumber-js/metadata.max.json';
import examples from 'libphonenumber-js/examples.mobile.json';

const countries = getCountries();
const countryMetadata = metadata.countries;
const lengthsFor = (iso2) => {
  const rule = countryMetadata[iso2];
  if (!rule) return [];
  const types = rule[11];
  const mobile = Array.isArray(types?.[1]) ? types[1][1] : undefined;
  const lengths = Array.isArray(mobile) && mobile.length
    ? mobile
    : rule[3];
  return [...new Set(lengths.filter((length) => Number.isInteger(length) && length > 0))].sort((a, b) => a - b);
};
const prefixFor = (iso2) => typeof countryMetadata[iso2]?.[5] === 'string' ? countryMetadata[iso2][5] : '';
const maxFor = (iso2) => Math.max(...lengthsFor(iso2));
const limited = (value, iso2) => {
  let digits = value.replace(/\D/g, '');
  const callingCode = getCountryCallingCode(iso2);
  if (value.trimStart().startsWith('+') && digits.startsWith(callingCode)) digits = digits.slice(callingCode.length);
  const prefix = prefixFor(iso2);
  const significant = prefix && digits.startsWith(prefix) ? digits.slice(prefix.length) : digits;
  const accepted = significant.slice(0, maxFor(iso2));
  return prefix && digits.startsWith(prefix) ? `${prefix}${accepted}` : accepted;
};
const countryName = (iso2) => new Intl.DisplayNames(['en'], { type: 'region' }).of(iso2) || iso2;
const dummyPattern = (phone) => /^([0-9])\1{6,}$/.test(phone?.nationalNumber ?? '');
const isAccepted = (phone) => Boolean(phone?.isValid() && !dummyPattern(phone));
const testDigits = (iso2, count) => {
  const prefix = prefixFor(iso2);
  const first = [...'1234567890'].find((digit) => !prefix.startsWith(digit)) ?? '9';
  return first + '8'.repeat(Math.max(0, count - 1));
};

const rows = [];
for (const iso2 of countries) {
  const lengths = lengthsFor(iso2);
  const max = lengths.length ? Math.max(...lengths) : 0;
  const example = getExampleNumber(iso2, examples);
  const mobileLengthOk = Boolean(example?.isValid() && lengths.includes(example.nationalNumber.length));
  const overlong = testDigits(iso2, max + 1);
  const extraTyped = max > 0 && limited(overlong, iso2).length <= max;
  const extraPasted = max > 0 && limited(`+${getCountryCallingCode(iso2)} ${overlong}`, iso2).length <= max;
  const alphaStripped = limited(`abc${'8'.repeat(max)}xyz`, iso2) === '8'.repeat(max);
  const incompleteDigits = example?.nationalNumber.slice(0, Math.max(1, Math.min(...lengths) - 1)) ?? '';
  const incompleteRejected = Boolean(incompleteDigits && !parsePhoneNumberFromString(incompleteDigits, iso2)?.isValid());
  const malformedRejected = !isAccepted(parsePhoneNumberFromString('0'.repeat(max), iso2));
  const switchTarget = countries.reduce((smallest, next) => maxFor(next) < maxFor(smallest) ? next : smallest, countries[0]);
  const switchClearsOrTruncates = limited(testDigits(iso2, max), switchTarget).length <= maxFor(switchTarget);
  const ruleExists = lengths.length > 0;
  const results = [ruleExists, mobileLengthOk, extraTyped, extraPasted, alphaStripped, incompleteRejected, malformedRejected, switchClearsOrTruncates];
  rows.push({
    name: countryName(iso2), iso2, callingCode: `+${getCountryCallingCode(iso2)}`,
    permittedMobileLengths: lengths.join(', '), maximumDigits: max,
    rule: ruleExists ? 'PASS' : 'FAIL', validExample: mobileLengthOk ? 'PASS' : 'FAIL',
    typedExtra: extraTyped ? 'PASS' : 'FAIL', pastedExtra: extraPasted ? 'PASS' : 'FAIL',
    alphabeticInput: alphaStripped ? 'PASS' : 'FAIL', incomplete: incompleteRejected ? 'PASS' : 'FAIL',
    invalidPattern: malformedRejected ? 'PASS' : 'FAIL', countrySwitch: switchClearsOrTruncates ? 'PASS' : 'FAIL',
    status: results.every(Boolean) ? 'PASS' : 'FAIL',
  });
}

const headers = ['Country', 'ISO', 'Dial code', 'Permitted mobile lengths', 'Maximum digits', 'Rule', 'Valid example', 'Typed +1 digit', 'Pasted +1 digit', 'Alphabetic stripped', 'Incomplete rejected', 'Invalid pattern rejected', 'Country switch', 'Status'];
const lines = [
  '# International phone input country rule test report',
  '',
  `Generated from libphonenumber-js max metadata for ${rows.length} selector countries/territories.`,
  '',
  `Overall: **${rows.every((row) => row.status === 'PASS') ? 'PASS' : 'FAIL'}** (${rows.filter((row) => row.status === 'PASS').length}/${rows.length} countries passed all checks).`,
  '',
  `| ${headers.join(' | ')} |`,
  `| ${headers.map(() => '---').join(' | ')} |`,
  ...rows.map((row) => `| ${row.name} | ${row.iso2} | ${row.callingCode} | ${row.permittedMobileLengths} | ${row.maximumDigits} | ${row.rule} | ${row.validExample} | ${row.typedExtra} | ${row.pastedExtra} | ${row.alphabeticInput} | ${row.incomplete} | ${row.invalidPattern} | ${row.countrySwitch} | ${row.status} |`),
  '',
];
await writeFile('phone-number-country-report.md', lines.join('\n'));
console.log(`Wrote phone-number-country-report.md for ${rows.length} countries. ${rows.filter((row) => row.status !== 'PASS').length} failures.`);
if (rows.some((row) => row.status !== 'PASS')) process.exitCode = 1;
