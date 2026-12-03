'use strict';

// Also embedded in the sandboxed chat preload for reading local page metadata.
function createCustomerDates() {
  const dayMs = 86400000;
  const formatter = new Intl.DateTimeFormat('en', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit' });

  function shanghaiDate(value = Date.now()) {
    const instant = new Date(value);
    if (Number.isNaN(instant.getTime())) return '';
    const parts = formatter.formatToParts(instant);
    return ['year', 'month', 'day'].map(type => parts.find(part => part.type === type).value).join('-');
  }

  function validDate(value) {
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value) || value < '1900-01-01') return false;
    const instant = new Date(`${value}T00:00:00Z`);
    return !Number.isNaN(instant.getTime()) && instant.toISOString().slice(0, 10) === value;
  }

  function dateParts(year, month, day) {
    const value = `${year}-${month.padStart(2, '0')}-${day.padStart(2, '0')}`;
    return validDate(value) ? value : '';
  }

  function metadataDate(value) {
    if (typeof value !== 'string') return '';
    const text = value.trim();
    if (/^\d{10}(?:\d{3})?$/.test(text)) return shanghaiDate(Number(text) * (text.length === 10 ? 1000 : 1));
    if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})$/i.test(text) && validDate(text.slice(0, 10))) return shanghaiDate(text);
    const part = text.startsWith('[') ? /^\[[^\]]{1,100},\s*([^\]]+)\]/.exec(text)?.[1]?.trim() : text;
    if (!part) return '';
    const yearFirst = /^(\d{4})[年/.-](\d{1,2})[月/.-](\d{1,2})日?$/.exec(part);
    if (yearFirst) return dateParts(...yearFirst.slice(1));
    const yearLast = /^(\d{1,2})[/.\-](\d{1,2})[/.\-](\d{4})$/.exec(part);
    if (!yearLast) return '';
    const [, first, second, year] = yearLast;
    if (+first > 12 && +second <= 12) return dateParts(year, second, first);
    if (+second > 12 && +first <= 12 || +first === +second) return dateParts(year, first, second);
    return '';
  }

  function describeDates(customer, now = Date.now()) {
    const today = shanghaiDate(now);
    const usable = value => validDate(value) && value <= today;
    const confirmed = usable(customer?.startDate);
    const startDate = confirmed ? customer.startDate : usable(customer?.earliestMessageDate) ? customer.earliestMessageDate : '';
    if (!startDate) return { startDate, today, source: 'none', label: '设置起始日', days: null };
    const days = (Date.parse(`${today}T00:00:00Z`) - Date.parse(`${startDate}T00:00:00Z`)) / dayMs + 1;
    return { startDate, today, source: confirmed ? 'confirmed' : 'visible', label: confirmed ? `第${days}天` : `至少${days}天`, days };
  }

  function nextDayDelay(now = Date.now()) {
    return Date.parse(`${shanghaiDate(now)}T00:00:00+08:00`) + dayMs - now;
  }

  return { shanghaiDate, validDate, metadataDate, describeDates, nextDayDelay };
}

module.exports = { createCustomerDates, ...createCustomerDates() };
