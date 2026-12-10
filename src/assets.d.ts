// PNG подключаются в воркер как бинарные данные (см. rules в wrangler.toml)
declare module "*.png" {
  const data: ArrayBuffer;
  export default data;
}
