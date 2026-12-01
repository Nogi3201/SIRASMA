import { ValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { ConfigService } from '@nestjs/config';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import cookieParser from 'cookie-parser';
import { AppModule } from './app.module.js';
import { getAllowedOrigins, isSwaggerEnabled, isSwaggerOrigin } from './config/security.config.js';

async function bootstrap() {
  const app = await NestFactory.create(AppModule);
  const configService = app.get(ConfigService);

  // Base64 transport expands a 5 MB file to ~6.7 MB. Keep a bounded parser
  // limit so valid document uploads are accepted without allowing large bodies.
  (app as any).useBodyParser('json', { limit: '7mb' });


  // Parse cookies (HttpOnly refresh token)
  app.use(cookieParser());

  // Enable CORS with credentials
  app.enableCors({
    origin: (origin: string | undefined, callback: (error: Error | null, allow?: boolean) => void) => {
      if (
        !origin ||
        getAllowedOrigins(configService).includes(origin) ||
        isSwaggerOrigin(origin, configService)
      ) {
        callback(null, true);
        return;
      }
      callback(new Error('Origin tidak diizinkan oleh kebijakan CORS.'));
    },
    credentials: true,
  });

  // Global prefix
  app.setGlobalPrefix('api');

  // Global DTO Validation pipe
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    }),
  );

  const port = process.env.BACKEND_PORT ?? 3000;

  const swaggerEnabled = isSwaggerEnabled(configService);

  if (swaggerEnabled) {
    const swaggerConfig = new DocumentBuilder()
      .setTitle('SIRASMA API')
      .setDescription(
        'Dokumentasi REST API Sistem Informasi Reservasi Asrama ULBI (SIRASMA)',
      )
      .setVersion('0.1.0')
      .addBearerAuth(
        {
          type: 'http',
          scheme: 'bearer',
          bearerFormat: 'JWT',
          description: 'Masukkan JWT access token dari endpoint POST /api/auth/login',
        },
        'bearer',
      )
      .addApiKey(
        {
          type: 'apiKey',
          in: 'header',
          name: 'x-csrf-token',
          description: 'Token CSRF dari GET /api/auth/csrf (wajib pada endpoint mutasi dengan CsrfGuard)',
        },
        'csrf-token',
      )
      .build();

    const documentFactory = () => SwaggerModule.createDocument(app, swaggerConfig);
    SwaggerModule.setup('docs', app, documentFactory, {
      useGlobalPrefix: true,
      customSiteTitle: 'SIRASMA API Docs',
      swaggerOptions: {
        persistAuthorization: true,
      },
    });
  }

  await app.listen(port);

  console.log(`Backend running on http://localhost:${port}/api`);
  if (swaggerEnabled) {
    console.log(`Swagger UI running on http://localhost:${port}/api/docs`);
  }
}
await bootstrap();
