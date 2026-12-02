import { TestBed } from '@angular/core/testing';
import { DiffViewComponent } from './diff-view.component';

describe('DiffViewComponent', () => {
  it('highlights added and removed words', async () => {
    const fixture = TestBed.createComponent(DiffViewComponent);
    fixture.componentRef.setInput('before', 'Die Biotonne wird montags geleert.');
    fixture.componentRef.setInput('after', 'Die Biotonne wird donnerstags geleert.');
    await fixture.whenStable();
    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelector('.diff-text ins')?.textContent).toBe('donnerstags');
    expect(el.querySelector('.diff-text del')?.textContent).toBe('montags');
    expect(el.textContent).toContain('1 Wörter hinzugefügt · 1 entfernt');
  });

  it('reports identical texts', async () => {
    const fixture = TestBed.createComponent(DiffViewComponent);
    fixture.componentRef.setInput('before', 'Gleich');
    fixture.componentRef.setInput('after', 'Gleich');
    await fixture.whenStable();
    expect((fixture.nativeElement as HTMLElement).textContent).toContain('Keine Unterschiede');
  });
});
