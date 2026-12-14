/** 由 Vite 加载的本地样式与静态纹理资源，不引入宿主环境全局类型。 */
declare module "*.css";
declare module "*.png" {
  const src: string;
  export default src;
}
