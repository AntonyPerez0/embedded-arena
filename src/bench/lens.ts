// What a camera adds to the scene: the mat and the table away from the point in focus are soft, the corners are a little darker, and the sensor has a fine grain.
// Everything else stays sharp at every distance, as in a product photo that is stacked from several shots: a learner reads row numbers, pin names, colour bands and scales.
// The mat and the table say so themselves: they write 0 into the picture's alpha. Whatever is drawn over them adds its own, also what one can see through.
import { BREADBOARD } from "../circuit/board.ts";
import {
  CustomBlending, DepthTexture, HalfFloatType, Matrix4, Mesh, OneFactor, OrthographicCamera, PlaneGeometry, ShaderMaterial, Vector2, WebGLRenderTarget, ZeroFactor,
  type Material, type MeshStandardMaterial, type PerspectiveCamera, type Scene, type Texture, type WebGLRenderer,
} from "three";

/** The width of the opening that light comes through, in mm. A 50 mm lens at about f/16. */
const OPENING = 3.2;
/** The widest blur, as a part of the picture's height. */
const WIDEST = 0.012;
/** Away from the breadboard, over how many mm the ground goes from sharp to as soft as the lens makes it. */
const CLEAR = { from: 4, to: 45 };
/** What covers the ground at least this much is a thing, and sharp. It is far below the thinnest glass here, and above the rounding of a pixel. */
const COVER = 0.1;

/** What the ground writes into the alpha: 0 for the lens. Without a lens the picture goes straight to the page, which would shine through. */
const mark = { value: 1 };

/** Let the lens make a material soft: the mat and the table, with the shadows and the light on them. */
export function onGround<M extends MeshStandardMaterial>(material: M): M {
  const patch = material.onBeforeCompile;
  material.onBeforeCompile = (shader, renderer) => {
    patch(shader, renderer);
    shader.uniforms.groundMark = mark;
    shader.fragmentShader = `uniform float groundMark;\n${shader.fragmentShader.replace("#include <opaque_fragment>", "#include <opaque_fragment>\ngl_FragColor.a = groundMark;")}`;
  };
  material.customProgramCacheKey = () => "ground";
  return material;
}

/** For light and smoke in the air, which are no things: the ground behind them stays as soft as it is. */
export function inTheAir<M extends Material>(material: M, blendDst: Material["blendDst"]): M {
  return Object.assign(material, { blending: CustomBlending, blendDst, blendSrcAlpha: ZeroFactor, blendDstAlpha: OneFactor });
}

/**
 * With how many samples for each pixel, at most 4, this machine can draw into a picture that holds more light than a screen shows.
 * 0 when it cannot, as on some older phones: then there is no lens. It is tried on a canvas of its own, because the Bench's own canvas needs to know before it is made.
 */
export function samplesForLens(): number {
  const gl = document.createElement("canvas").getContext("webgl2");
  if (!gl) return 0;
  try {
    if (!gl.getExtension("EXT_color_buffer_float") && !gl.getExtension("EXT_color_buffer_half_float")) return 0;
    const offered = [gl.RGBA16F, gl.DEPTH_COMPONENT24].map((format) => Math.max(0, ...((gl.getInternalformatParameter(gl.RENDERBUFFER, format, gl.SAMPLES) as Int32Array | null) ?? [])));
    const samples = Math.min(4, ...offered);
    const isComplete = (attach: () => void) => {
      gl.bindFramebuffer(gl.FRAMEBUFFER, gl.createFramebuffer());
      attach();
      return gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
    };
    const drawn = isComplete(() => {
      for (const [place, format] of [[gl.COLOR_ATTACHMENT0, gl.RGBA16F], [gl.DEPTH_ATTACHMENT, gl.DEPTH_COMPONENT24]]) {
        const buffer = gl.createRenderbuffer();
        gl.bindRenderbuffer(gl.RENDERBUFFER, buffer);
        gl.renderbufferStorageMultisample(gl.RENDERBUFFER, samples, format, 4, 4);
        gl.framebufferRenderbuffer(gl.FRAMEBUFFER, place, gl.RENDERBUFFER, buffer);
      }
    });
    const read = isComplete(() => {
      for (const [place, format] of [[gl.COLOR_ATTACHMENT0, gl.RGBA16F], [gl.DEPTH_ATTACHMENT, gl.DEPTH_COMPONENT24]]) {
        const texture = gl.createTexture();
        gl.bindTexture(gl.TEXTURE_2D, texture);
        gl.texStorage2D(gl.TEXTURE_2D, 1, format, 4, 4);
        gl.framebufferTexture2D(gl.FRAMEBUFFER, place, gl.TEXTURE_2D, texture, 0);
      }
    });
    return drawn && read ? samples : 0;
  } finally {
    gl.getExtension("WEBGL_lose_context")?.loseContext();
  }
}

export class Lens {
  private readonly picture: WebGLRenderTarget;
  private readonly material = new ShaderMaterial({
    uniforms: { picture: { value: null as Texture | null }, depth: { value: null as Texture | null }, size: { value: new Vector2() }, back: { value: new Matrix4() }, near: { value: 1 }, far: { value: 1 }, focus: { value: 1 }, spread: { value: 0 } },
    depthTest: false, depthWrite: false,
    vertexShader: "void main() { gl_Position = vec4(position.xy, 0.0, 1.0); }",
    fragmentShader: /* glsl */ `
      uniform sampler2D picture; uniform sampler2D depth; uniform vec2 size; uniform mat4 back;
      uniform float near; uniform float far; uniform float focus; uniform float spread;
      /** The radius of the disc that a point becomes, in pixels. */
      float blur(float deep, float alpha) {
        float away = near * far / (far - deep * (far - near));
        return step(alpha, ${COVER}) * min(spread * abs(1.0 / focus - 1.0 / away), ${WIDEST}) * size.y;
      }
      void main() {
        // From the pixel and not from the pane's corners: three.js rounds the size of the window and of the canvas differently, and a slip of a part of a pixel would soften the print.
        vec2 at = gl_FragCoord.xy / size;
        vec4 sum = texture2D(picture, at);
        float deep = texture2D(depth, at).r;
        float disc = blur(deep, sum.a);
        float loose = 0.0;
        if (disc > 0.0) {
          // Close to the breadboard the ground is sharp too, as if it lay in the same shot.
          vec4 there = back * vec4(vec3(at, deep) * 2.0 - 1.0, 1.0);
          float beside = length(max(abs(there.xz / there.w) - vec2(${(BREADBOARD.width / 2).toFixed(2)}, ${(BREADBOARD.depth / 2).toFixed(2)}), 0.0));
          loose = smoothstep(${CLEAR.from}.0, ${CLEAR.to}.0, beside);
          disc *= loose;
        }
        float total = 1.0;
        if (disc > 0.6) {
          for (int i = 0; i < 24; i++) {
            float r = sqrt((float(i) + 0.5) / 24.0) * disc;
            float turn = float(i) * 2.399963;
            vec2 p = at + r * vec2(cos(turn), sin(turn)) / size;
            // What is sharp does not bleed into the soft ground beside it.
            vec4 other = texture2D(picture, p);
            float share = smoothstep(r - 1.0, r + 1.0, blur(texture2D(depth, p).r, other.a) * loose + 0.5);
            sum += other * share;
            total += share;
          }
        }
        vec2 off = at - 0.5;
        gl_FragColor = vec4(sum.rgb / total * (1.0 - 0.45 * dot(off, off)), 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
        gl_FragColor.rgb += (fract(52.9829189 * fract(dot(floor(gl_FragCoord.xy), vec2(0.06711056, 0.00583715)))) - 0.5) * 0.012;
      }`,
  });
  private readonly pane = new Mesh(new PlaneGeometry(2, 2), this.material);
  private readonly flat = new OrthographicCamera();

  constructor(samples: number) {
    this.picture = new WebGLRenderTarget(1, 1, { type: HalfFloatType, samples, depthTexture: new DepthTexture(1, 1) });
    this.material.uniforms.picture.value = this.picture.texture;
    this.material.uniforms.depth.value = this.picture.depthTexture;
    this.pane.frustumCulled = false;
    mark.value = 0;
  }

  /** Draw the scene, sharp at `focus` mm from the camera. */
  render(renderer: WebGLRenderer, scene: Scene, camera: PerspectiveCamera, focus: number): void {
    const { size, back, near, far, focus: sharp, spread } = this.material.uniforms;
    renderer.getDrawingBufferSize(size.value);
    if (this.picture.width !== size.value.x || this.picture.height !== size.value.y) this.picture.setSize(size.value.x, size.value.y);
    near.value = camera.near;
    far.value = camera.far;
    sharp.value = focus;
    spread.value = (OPENING * camera.zoom) / (4 * Math.tan((camera.fov * Math.PI) / 360));
    renderer.setRenderTarget(this.picture);
    renderer.render(scene, camera);
    // Drawing the scene has just brought the camera's matrices up to date.
    back.value.multiplyMatrices(camera.matrixWorld, camera.projectionMatrixInverse);
    renderer.setRenderTarget(null);
    renderer.render(this.pane, this.flat);
  }

  dispose(): void {
    this.picture.depthTexture?.dispose();
    this.picture.dispose();
    this.material.dispose();
    this.pane.geometry.dispose();
  }
}
