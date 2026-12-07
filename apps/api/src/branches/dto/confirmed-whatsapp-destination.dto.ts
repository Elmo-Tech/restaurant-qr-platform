import { Transform, Type } from 'class-transformer';
import { IsOptional, IsString, MaxLength, ValidateIf, ValidateNested } from 'class-validator';

/** Blank strings mean "no destination" (null), like the number field itself. */
function trimToNull(value: unknown): unknown {
  if (typeof value !== 'string') return value;
  const trimmed = value.trim();
  return trimmed.length === 0 ? null : trimmed;
}

/**
 * The exact effective destination pair a Staff member confirmed (DEC-078): where this Branch's WhatsApp
 * orders go now (`currentNumber`) and where they would go after the save (`nextNumber`); `null` = no
 * destination. Both keys are required so a confirmation can never be implied. The Backend accepts it only
 * if it still equals the authoritative pair read under lock; otherwise it answers 409 with the fresh pair.
 */
export class ConfirmedWhatsappDestinationDto {
  @Transform(({ value }) => trimToNull(value))
  @ValidateIf((o: ConfirmedWhatsappDestinationDto) => o.currentNumber !== null)
  @IsString()
  @MaxLength(40)
  currentNumber!: string | null;

  @Transform(({ value }) => trimToNull(value))
  @ValidateIf((o: ConfirmedWhatsappDestinationDto) => o.nextNumber !== null)
  @IsString()
  @MaxLength(40)
  nextNumber!: string | null;
}

/** Shared property declaration for the Create / Update Branch DTOs. */
export function ConfirmedWhatsappDestinationProperty(): PropertyDecorator {
  return (target, key) => {
    IsOptional()(target, key);
    ValidateNested()(target, key);
    Type(() => ConfirmedWhatsappDestinationDto)(target, key);
  };
}
