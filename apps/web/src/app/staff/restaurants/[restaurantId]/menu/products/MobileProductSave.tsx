import { Button } from '../../../../../../components/ui/Button';

/** The same form submission as the desktop header, kept above the Staff mobile dock. */
export function MobileProductSave({ disabled, label }: { disabled: boolean; label: string }) {
  return (
    <div
      data-testid="product-mobile-save"
      className="sticky bottom-[calc(5.5rem+env(safe-area-inset-bottom))] z-20 rounded-xl border border-border bg-card/95 p-3 shadow-sm backdrop-blur lg:hidden"
    >
      <Button type="submit" size="lg" disabled={disabled} className="w-full">
        {label}
      </Button>
    </div>
  );
}
