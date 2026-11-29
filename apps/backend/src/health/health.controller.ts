import { Controller, Get } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';

@ApiTags('Health')
@Controller('health')
export class HealthController {
  @Get()
  check() {
    return {
      success: true,
      status: 'ok',
      timestamp: new Date().toISOString(),
      service: 'SIRASMA API',
      environment: process.env.NODE_ENV ?? 'development',
    };
  }
}

