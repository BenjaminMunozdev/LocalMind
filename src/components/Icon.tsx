import React from 'react';
import {StyleSheet, View, type ViewStyle} from 'react-native';
import {icon} from '../theme';

/**
 * Iconos de trazo dibujados con Views.
 *
 * El proyecto no tiene librería de iconos, y la que haría falta (SVG) es
 * nativa. Con bordes, rotaciones y algún triángulo de borde alcanza para el
 * repertorio del diseño. El trazo y los tamaños salen del tema; las
 * proporciones de cada dibujo son fracciones del tamaño, para que el mismo
 * icono valga a 14 o a 22.
 */
export type IconName =
  | 'chevronDown'
  | 'chevronRight'
  | 'pencil'
  | 'arrowUp'
  | 'arrowDown'
  | 'stop'
  | 'copy'
  | 'check'
  | 'crosshair'
  | 'plus'
  | 'sliders'
  | 'search'
  | 'lock'
  | 'regenerate'
  | 'download';

const ST = icon.stroke;
/** Desplazamiento para centrar una flecha hecha de un cuadrado girado 45°. */
const HALF_DIAGONAL = Math.SQRT1_2 / 2;

export default function Icon({
  name,
  size,
  tint,
}: {
  name: IconName;
  size: number;
  tint: string;
}) {
  return (
    <View
      style={{width: size, height: size}}
      pointerEvents="none"
      accessible={false}>
      {draw(name, size, tint)}
    </View>
  );
}

/** Trazo recto con los extremos redondeados. */
function bar(tint: string, x: number, y: number, w: number, h: number) {
  return (
    <View
      style={[
        s.abs,
        {left: x, top: y, width: w, height: h, backgroundColor: tint},
        {borderRadius: ST / 2},
      ]}
    />
  );
}

/**
 * Flecha: un cuadrado con dos bordes, girado 45°. `shift` aparta su centro
 * para que la punta quede donde se pide en vez de en el centro.
 */
function chevron(
  tint: string,
  size: number,
  side: number,
  rotate: string,
  edges: ViewStyle,
  shift: {x?: number; y?: number} = {},
) {
  return (
    <View
      style={[
        s.abs,
        {
          left: (size - side) / 2 + (shift.x ?? 0),
          top: (size - side) / 2 + (shift.y ?? 0),
          width: side,
          height: side,
          borderColor: tint,
          transform: [{rotate}],
        },
        edges,
      ]}
    />
  );
}

function draw(name: IconName, size: number, tint: string) {
  switch (name) {
    case 'chevronDown': {
      const side = size * 0.5;
      return chevron(tint, size, side, '45deg', s.bottomRight, {
        y: -side * HALF_DIAGONAL,
      });
    }
    case 'chevronRight': {
      const side = size * 0.5;
      return chevron(tint, size, side, '-45deg', s.bottomRight, {
        x: -side * HALF_DIAGONAL,
      });
    }
    case 'arrowUp':
    case 'arrowDown': {
      const up = name === 'arrowUp';
      const side = size * 0.42;
      const top = size * 0.16;
      const len = size * 0.68;
      return (
        <>
          {bar(tint, (size - ST) / 2, top, ST, len)}
          {chevron(
            tint,
            size,
            side,
            '45deg',
            up ? s.topLeft : s.bottomRight,
            {
              y: up
                ? top + side * Math.SQRT1_2 - size / 2
                : top + len - side * Math.SQRT1_2 - size / 2,
            },
          )}
        </>
      );
    }
    case 'download': {
      // Flecha hacia abajo sobre una bandeja.
      const side = size * 0.38;
      const top = size * 0.1;
      const len = size * 0.56;
      return (
        <>
          {bar(tint, (size - ST) / 2, top, ST, len)}
          {chevron(tint, size, side, '45deg', s.bottomRight, {
            y: top + len - side * Math.SQRT1_2 - size / 2,
          })}
          {bar(tint, size * 0.14, size * 0.86 - ST, size * 0.72, ST)}
        </>
      );
    }
    case 'stop':
      return (
        <View
          style={[
            s.abs,
            s.origin,
            {
              width: size,
              height: size,
              borderRadius: icon.stopRadius,
              backgroundColor: tint,
            },
          ]}
        />
      );
    case 'copy': {
      // Un cuadrado delante y, detrás, solo la esquina que asoma.
      const side = size * 0.58;
      const corner = size * 0.14;
      return (
        <>
          <View
            style={[
              s.abs,
              {
                left: size * 0.1,
                top: size * 0.32,
                width: side,
                height: side,
                borderWidth: ST,
                borderColor: tint,
                borderRadius: corner,
              },
            ]}
          />
          <View
            style={[
              s.abs,
              {
                left: size * 0.32,
                top: size * 0.1,
                width: side,
                height: side,
                borderTopWidth: ST,
                borderRightWidth: ST,
                borderColor: tint,
                borderTopRightRadius: corner,
              },
            ]}
          />
        </>
      );
    }
    case 'check': {
      const w = size * 0.3;
      const h = size * 0.56;
      return (
        <View
          style={[
            s.abs,
            {
              left: (size - w) / 2,
              top: (size - h) / 2 - size * 0.06,
              width: w,
              height: h,
              borderColor: tint,
              transform: [{rotate: '45deg'}],
            },
            s.bottomRight,
          ]}
        />
      );
    }
    case 'crosshair': {
      // Círculo pequeño con cuatro trazos cortos alrededor.
      const d = size * 0.36;
      const len = size * 0.18;
      const near = size * 0.04;
      const far = size - near - len;
      const mid = (size - ST) / 2;
      return (
        <>
          <View
            style={[
              s.abs,
              {
                left: (size - d) / 2,
                top: (size - d) / 2,
                width: d,
                height: d,
                borderRadius: d / 2,
                borderWidth: ST,
                borderColor: tint,
              },
            ]}
          />
          {bar(tint, mid, near, ST, len)}
          {bar(tint, mid, far, ST, len)}
          {bar(tint, near, mid, len, ST)}
          {bar(tint, far, mid, len, ST)}
        </>
      );
    }
    case 'plus': {
      const len = size * 0.64;
      const start = (size - len) / 2;
      const mid = (size - ST) / 2;
      return (
        <>
          {bar(tint, start, mid, len, ST)}
          {bar(tint, mid, start, ST, len)}
        </>
      );
    }
    case 'regenerate': {
      // Flecha circular: un aro abierto entre las 12 y las 3, con la punta
      // en las 12 apuntando hacia el hueco.
      const d = size * 0.72;
      const o = (size - d) / 2;
      const side = size * 0.3;
      return (
        <>
          <View
            style={[
              s.abs,
              s.openTop,
              {
                left: o,
                top: o,
                width: d,
                height: d,
                borderRadius: d / 2,
                borderWidth: ST,
                borderColor: tint,
                transform: [{rotate: '45deg'}],
              },
            ]}
          />
          {chevron(tint, size, side, '-45deg', s.bottomRight, {
            x: -side * HALF_DIAGONAL,
            y: o - size / 2,
          })}
        </>
      );
    }
    case 'lock': {
      // Candado: cuerpo de 10×7 abajo y arco de 6 de ancho encima.
      const u = size / 16;
      return (
        <>
          <View
            style={[
              s.abs,
              s.openBottom,
              {
                left: 5 * u,
                top: 2 * u,
                width: 6 * u,
                height: 5 * u + ST,
                borderTopWidth: ST,
                borderLeftWidth: ST,
                borderRightWidth: ST,
                borderColor: tint,
                borderTopLeftRadius: 3 * u,
                borderTopRightRadius: 3 * u,
              },
            ]}
          />
          <View
            style={[
              s.abs,
              {
                left: 3 * u,
                top: 7 * u,
                width: 10 * u,
                height: 7 * u,
                borderWidth: ST,
                borderColor: tint,
                borderRadius: 1.5 * u,
              },
            ]}
          />
        </>
      );
    }
    case 'search': {
      // Lupa: un aro arriba a la izquierda y el mango en diagonal.
      const ring = size * 0.62;
      const handle = size * 0.34;
      return (
        <>
          <View
            style={[
              s.abs,
              {
                left: size * 0.06,
                top: size * 0.06,
                width: ring,
                height: ring,
                borderRadius: ring / 2,
                borderWidth: ST,
                borderColor: tint,
              },
            ]}
          />
          <View
            style={[
              s.abs,
              {
                // Centro del mango sobre la diagonal, fuera del aro.
                left: size * 0.78 - handle / 2,
                top: size * 0.78 - ST / 2,
                width: handle,
                height: ST,
                borderRadius: ST / 2,
                backgroundColor: tint,
                transform: [{rotate: '45deg'}],
              },
            ]}
          />
        </>
      );
    }
    case 'sliders': {
      // Controles en estilo pixel, en la grilla de 16 del robot: tres barras
      // de 12×1 (y = 3, 8, 13) y una perilla de 3×3 centrada en cada una.
      const u = size / 16;
      const pixel = (x: number, y: number, w: number, h: number, key: string) => (
        <View
          key={key}
          style={[
            s.abs,
            {left: x * u, top: y * u, width: w * u, height: h * u, backgroundColor: tint},
          ]}
        />
      );
      return (
        <>
          {[
            {y: 3, knob: 9},
            {y: 8, knob: 4},
            {y: 13, knob: 10},
          ].flatMap(({y, knob}) => [
            pixel(2, y, 12, 1, `bar${y}`),
            pixel(knob, y - 1, 3, 3, `knob${y}`),
          ])}
        </>
      );
    }
    case 'pencil': {
      // Cuerpo con contorno, banda de la goma y punta llena, girado 45°.
      const w = size * 0.26;
      const left = (size - w) / 2;
      const bodyTop = size * 0.04;
      const bodyH = size * 0.62;
      return (
        <View style={[StyleSheet.absoluteFill, s.pencil]}>
          <View
            style={[
              s.abs,
              {
                left,
                top: bodyTop,
                width: w,
                height: bodyH,
                borderWidth: ST,
                borderColor: tint,
                borderRadius: ST,
              },
            ]}
          />
          {bar(tint, left, bodyTop + size * 0.16, w, ST)}
          <View
            style={[
              s.abs,
              s.triangle,
              {
                left,
                top: bodyTop + bodyH,
                borderLeftWidth: w / 2,
                borderRightWidth: w / 2,
                borderTopWidth: size * 0.22,
                borderTopColor: tint,
              },
            ]}
          />
        </View>
      );
    }
  }
}

const s = StyleSheet.create({
  openBottom: {borderBottomWidth: 0},
  openTop: {borderTopColor: 'transparent'},
  abs: {position: 'absolute'},
  origin: {left: 0, top: 0},
  /** Triángulo de borde: caja vacía con los laterales transparentes. */
  triangle: {
    width: 0,
    height: 0,
    borderLeftColor: 'transparent',
    borderRightColor: 'transparent',
  },
  bottomRight: {borderRightWidth: ST, borderBottomWidth: ST},
  topLeft: {borderTopWidth: ST, borderLeftWidth: ST},
  pencil: {transform: [{rotate: '45deg'}]},
});
