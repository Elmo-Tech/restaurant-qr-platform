import {
  Body, Controller, HttpCode, HttpStatus, Param, ParseUUIDPipe, Post, Put,
  Req, UseGuards, BadRequestException,
} from '@nestjs/common';
import {
  ArrayMaxSize, ArrayMinSize, IsArray, IsIn, IsInt, IsOptional, IsString,
  IsUUID, Matches, MaxLength, Min,
} from 'class-validator';
import { AuthGuard } from '../auth/guard/auth.guard';
import { CsrfGuard } from '../auth/csrf/csrf.guard';
import { RestaurantAccessGuard } from '../auth/guard/restaurant-access.guard';
import { PermissionGuard } from '../auth/guard/permission.guard';
import { AllBranchesRequiredGuard } from '../auth/guard/all-branches-required.guard';
import type { RestaurantAuthorizedRequest } from '../auth/guard/restaurant-authorized-request';
import { PERMISSIONS } from '../auth/permission/permission';
import { RequirePermission } from '../auth/permission/require-permission.decorator';
import { FoodImageMatchingService } from './food-image-matching.service';

class SuggestImageDto {
  @IsIn(['PRODUCT', 'CATEGORY'])
  kind!: 'PRODUCT' | 'CATEGORY';

  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(5)
  @IsString({ each: true })
  @MaxLength(500, { each: true })
  names!: string[];

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(5)
  @IsString({ each: true })
  @MaxLength(2000, { each: true })
  descriptions?: string[];

  @IsOptional()
  @IsUUID()
  categoryId?: string;
}

class AssignImageDto {
  @IsUUID()
  imageId!: string;

  @IsInt()
  @Min(0)
  expectedRevision!: number;

  @IsString()
  @Matches(/^[a-f0-9]{64}$/)
  contextKey!: string;

  // Compare only, never persisted or used as assignment authority.
  @IsOptional()
  @IsString()
  @MaxLength(2048)
  expectedCurrentImageAssetPath?: string | null;
}

@Controller('restaurants/:restaurantId/food-image-suggestions')
@UseGuards(AuthGuard, CsrfGuard, RestaurantAccessGuard, PermissionGuard, AllBranchesRequiredGuard)
@RequirePermission(PERMISSIONS.MENU_MANAGE)
export class FoodImageMatchingController {
  constructor(private readonly matching: FoodImageMatchingService) {}

  @Post()
  @HttpCode(HttpStatus.OK)
  async suggest(@Body() dto: SuggestImageDto, @Req() req: RestaurantAuthorizedRequest) {
    return { data: await this.matching.suggestOne(req.restaurantAccess.restaurantId, {
      kind: dto.kind,
      names: dto.names,
      descriptions: dto.descriptions,
    }, dto.categoryId) };
  }

  @Put(':kind/:entityId')
  @HttpCode(HttpStatus.OK)
  async assign(
    @Param('kind') kind: string,
    @Param('entityId', ParseUUIDPipe) entityId: string,
    @Body() dto: AssignImageDto,
    @Req() req: RestaurantAuthorizedRequest,
  ) {
    if (kind !== 'PRODUCT' && kind !== 'CATEGORY') throw new BadRequestException({
      error: { code: 'VALIDATION_ERROR', message: 'Invalid image target kind.' },
    });
    return { data: await this.matching.assign({
      restaurantId: req.restaurantAccess.restaurantId,
      entityId,
      kind,
      imageId: dto.imageId,
      expectedRevision: dto.expectedRevision,
      contextKey: dto.contextKey,
      expectedCurrentImageAssetPath: dto.expectedCurrentImageAssetPath,
    }) };
  }
}
