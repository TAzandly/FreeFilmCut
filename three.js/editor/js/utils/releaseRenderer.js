/**
 * Release a Three.js WebGL/WebGPU renderer so the browser drops the GPU context.
 * `renderer.dispose()` alone does not call WEBGL_lose_context — repeated
 * New/Open Project would leak contexts until Chrome kills the oldest
 * ("Too many active WebGL contexts").
 *
 * @param {object|null|undefined} renderer
 */
export function releaseRenderer( renderer ) {

	if ( ! renderer ) return;

	try {

		if ( typeof renderer.setAnimationLoop === 'function' ) {

			renderer.setAnimationLoop( null );

		}

	} catch ( e ) {

		/* ignore */

	}

	try {

		if ( typeof renderer.forceContextLoss === 'function' ) {

			renderer.forceContextLoss();

		}

	} catch ( e ) {

		/* ignore */

	}

	try {

		renderer.dispose();

	} catch ( e ) {

		/* ignore */

	}

}
