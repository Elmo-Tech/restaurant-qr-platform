import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsDefined,
  IsArray,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateIf,
  ValidateNested,
} from 'class-validator';

export const FOOD_SECTORS = [
  'RESTAURANT',
  'CAFE',
  'SWEETS',
  'BUTCHER',
  'HOME_FOOD',
] as const;
export const FOOD_PRESENTATIONS = [
  'UNSPECIFIED',
  'RAW',
  'COOKED',
  'READY_TO_SERVE',
] as const;
export const FOOD_STATUSES = ['DRAFT', 'PUBLISHED', 'ARCHIVED'] as const;

export class FoodImageListQueryDto {
  @IsOptional() @IsString() @MaxLength(120) search?: string;
  @IsOptional() @IsIn(FOOD_STATUSES) status?: (typeof FOOD_STATUSES)[number];
  @IsOptional()
  @IsIn(FOOD_PRESENTATIONS)
  presentation?: (typeof FOOD_PRESENTATIONS)[number];
  @IsOptional() @IsIn(FOOD_SECTORS) sector?: (typeof FOOD_SECTORS)[number];
  @IsOptional() @IsUUID('4') groupId?: string;
  @IsOptional() @IsUUID('4') categoryId?: string;
  @IsOptional() @IsUUID('4') subcategoryId?: string;
  @IsOptional() @IsIn(['CLASSIFIED', 'UNCLASSIFIED']) classification?:
    'CLASSIFIED' | 'UNCLASSIFIED';
  // Comma-separated canonical UUIDs, AND semantics, bounded on the server.
  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.split(',') : value,
  )
  @IsArray()
  @ArrayMaxSize(30)
  @ArrayUnique()
  @IsUUID('4', { each: true })
  tagIds?: string[];
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(1000000)
  page?: number;
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  pageSize?: number;
}

export class FoodTagListQueryDto {
  @IsOptional() @IsString() @MaxLength(120) search?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(50) limit?: number;
}

export class FoodTagSuggestQueryDto {
  @IsString() @MinLength(1) @MaxLength(160) name!: string;
}

export class ReviewFoodImageDto {
  @IsString() @MinLength(2) @MaxLength(160) name!: string;
  @IsIn(['RAW', 'COOKED', 'READY_TO_SERVE']) presentation!:
    'RAW' | 'COOKED' | 'READY_TO_SERVE';
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(5)
  @IsIn(FOOD_SECTORS, { each: true })
  sectors!: (typeof FOOD_SECTORS)[number][];
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(30)
  @IsUUID('4', { each: true })
  tagIds!: string[];
}

export class BulkFoodImageDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(100)
  @IsUUID('4', { each: true })
  ids!: string[];
  @IsOptional()
  @IsIn(FOOD_PRESENTATIONS)
  presentation?: (typeof FOOD_PRESENTATIONS)[number];
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(5)
  @IsIn(FOOD_SECTORS, { each: true })
  sectors?: (typeof FOOD_SECTORS)[number][];
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(30)
  @IsUUID('4', { each: true })
  addTagIds?: string[];
}

export class FoodImageIdsDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(100)
  @IsUUID('4', { each: true })
  ids!: string[];
}

/** New taxonomy contract. Drafts can be incomplete; approval cannot. */
export class FoodImageMetadataDto {
  @IsInt() @Min(0) @Max(2147483646) expectedRevision!: number;
  @IsString() @MinLength(2) @MaxLength(160) name!: string;
  @IsOptional() @IsString() @MaxLength(160) nameAr?: string | null;
  @IsOptional() @IsString() @MaxLength(160) nameEn?: string | null;
  @IsOptional() @IsString() @MaxLength(160) nameIt?: string | null;
  // Explicit null clears a classification; missing values are not silently accepted.
  @ValidateIf((_object: unknown, value: unknown) => value !== null)
  @IsUUID('4')
  categoryId!: string | null;
  @ValidateIf((_object: unknown, value: unknown) => value !== null)
  @IsUUID('4')
  subcategoryId!: string | null;
  @IsArray()
  @ArrayMaxSize(30)
  @ArrayUnique()
  @IsUUID('4', { each: true })
  tagIds!: string[];
}

export class FoodImageRevisionDto {
  @IsUUID('4') id!: string;
  @IsInt() @Min(0) @Max(2147483646) expectedRevision!: number;
}

export class FoodImagePermanentDeleteDto {
  @IsInt() @Min(0) @Max(2147483647) expectedRevision!: number;
  @IsIn(['DELETE']) confirmation!: 'DELETE';
}

export class FoodImageBatchDto {
  @IsDefined()
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(100)
  @ArrayUnique((item: FoodImageRevisionDto) => item?.id)
  @ValidateNested({ each: true })
  @Type(() => FoodImageRevisionDto)
  images!: FoodImageRevisionDto[];
}

export class FoodImageTaxonomyBulkDto extends FoodImageBatchDto {
  @IsOptional() @IsUUID('4') categoryId?: string | null;
  @IsOptional() @IsUUID('4') subcategoryId?: string | null;
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(30)
  @ArrayUnique()
  @IsUUID('4', { each: true })
  addTagIds?: string[];
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(30)
  @ArrayUnique()
  @IsUUID('4', { each: true })
  removeTagIds?: string[];
}
