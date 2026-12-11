import { IsNotEmpty, IsString, MaxLength } from 'class-validator';

export class CreateImportDto {
  @IsString()
  @MaxLength(200)
  name: string;

  // CSV text of the file. 2 MB is about 5000 rows, the worker's limit.
  @IsString()
  @IsNotEmpty()
  @MaxLength(2_000_000)
  csv: string;
}
