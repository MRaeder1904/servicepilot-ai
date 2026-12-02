import { MatPaginatorIntl } from '@angular/material/paginator';

export function germanPaginatorIntl(): MatPaginatorIntl {
  const intl = new MatPaginatorIntl();
  intl.itemsPerPageLabel = 'Einträge pro Seite';
  intl.nextPageLabel = 'Nächste Seite';
  intl.previousPageLabel = 'Vorherige Seite';
  intl.firstPageLabel = 'Erste Seite';
  intl.lastPageLabel = 'Letzte Seite';
  intl.getRangeLabel = (page, pageSize, length) => {
    if (length === 0) return '0 von 0';
    const start = page * pageSize + 1;
    const end = Math.min(length, (page + 1) * pageSize);
    return `${start}–${end} von ${length}`;
  };
  return intl;
}
