import {
  IsEmail,
  IsEnum,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches,
  Max,
  Min,
  MinLength,
} from 'class-validator';
import { student_gender } from '@prisma/client';

export class RegisterStudentDto {
  @IsString()
  @IsNotEmpty()
  @Matches(/^[A-Za-z0-9]+$/, { message: 'NIM harus berupa karakter alfanumerik tanpa spasi' })
  nim: string;

  @IsString()
  @IsNotEmpty()
  @MinLength(3, { message: 'Nama lengkap minimal 3 karakter' })
  fullName: string;

  @IsEmail({}, { message: 'Format email tidak valid' })
  @IsNotEmpty()
  email: string;

  @IsString()
  @IsNotEmpty()
  @MinLength(8, { message: 'Password minimal 8 karakter' })
  @Matches(/^(?=.*[a-z])(?=.*[A-Z])(?=.*\d)(?=.*[^A-Za-z0-9])/, {
    message: 'Password harus mengandung huruf besar, huruf kecil, angka, dan karakter khusus',
  })
  password: string;

  @IsString()
  @IsNotEmpty()
  confirmPassword: string;

  @IsString()
  @IsNotEmpty()
  studyProgram: string;

  @IsInt({ message: 'Tahun masuk harus berupa angka' })
  @Min(2000, { message: 'Tahun masuk tidak valid' })
  @Max(2100, { message: 'Tahun masuk tidak valid' })
  admissionYear: number;

  @IsInt({ message: 'Semester aktif harus berupa angka' })
  @Min(1, { message: 'Semester aktif minimal 1' })
  @Max(14, { message: 'Semester aktif maksimal 14' })
  activeSemester: number;

  @IsString()
  @IsNotEmpty()
  whatsappNumber: string;

  @IsEnum(student_gender, { message: 'Jenis kelamin harus MALE atau FEMALE' })
  @IsOptional()
  gender?: student_gender;
}

