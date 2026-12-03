import { ArrayMaxSize, ArrayUnique, IsArray, IsIn, IsInt, IsOptional, IsString, IsUUID, Max, MaxLength, Min } from 'class-validator';

export class FoodImagePickerDto {
  @IsIn(['ALTERNATIVES', 'LIBRARY'])
  mode!: 'ALTERNATIVES' | 'LIBRARY';

  @IsOptional() @IsInt() @Min(1) @Max(10000)
  page?: number;

  @IsOptional() @IsString() @MaxLength(120)
  search?: string;

  @IsOptional() @IsUUID()
  groupId?: string;

  @IsOptional() @IsUUID()
  categoryId?: string;

  @IsOptional() @IsUUID()
  subcategoryId?: string;

  @IsOptional() @IsArray() @ArrayMaxSize(10) @ArrayUnique() @IsUUID('4', { each: true })
  tagIds?: string[];
}
