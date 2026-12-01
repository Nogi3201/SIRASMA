import { Type } from 'class-transformer';
import { IsEnum, IsInt, IsNotEmpty, IsOptional, IsString, MaxLength, Min } from 'class-validator';
import { student_gender } from '@prisma/client';

export class UpdateStudentProfileDto {
  @IsString() @IsNotEmpty() @MaxLength(160) @IsOptional() fullName?: string;
  @IsString() @IsNotEmpty() @MaxLength(160) @IsOptional() studyProgram?: string;
  @Type(() => Number) @IsInt() @Min(1) @IsOptional() activeSemester?: number;
  @IsEnum(student_gender) @IsOptional() gender?: student_gender;
}
